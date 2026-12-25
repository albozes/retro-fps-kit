// Items in the world: weapon spots of the level, weapons that guards drop, weapons that a swap leaves behind,
// and the lucky crate (placeholder name). The sim owns the items. The client draws them and shows the prompt
// with the same `itemInReach` function. Values: `data/pickups.json`.
import { hasWeapon } from "./catalog.ts";
import pickupData from "@game/data/pickups.json" with { type: "json" };
import { secondsToTicks } from "./fixedClock.ts";
import type { Level } from "./level.ts";
import type { Vec3 } from "./math.ts";
import { carries } from "./tools.ts";
import { firstOf, modules } from "./module.ts";
import type { ModuleItems } from "./module.ts";
import type { PlayerState } from "./player.ts";

export interface PickupTuning {
  /** A player can take an item when the item is this near to the feet, seen from above. */
  readonly reachMeters: number;
  /** And when the item is at most this far above or below the feet. */
  readonly reachHeightMeters: number;
  /** The weapon is ready to fire this long after a swap. */
  readonly swapSeconds: number;
  /** An empty weapon spot shows its home weapon again after this time. */
  readonly spotRespawnSeconds: number;
  /** A weapon that a guard drops lies this long. */
  readonly dropSeconds: number;
  /** A weapon that a swap leaves behind lies this long. */
  readonly leftSeconds: number;
  /** At most this many dropped and left weapons. A new one removes the oldest. */
  readonly maxLoose: number;
  readonly luckyCrate: {
    /** The crate shows changing weapons this long after it opens. */
    readonly rollSeconds: number;
    /** Then it offers one weapon this long. */
    readonly offerSeconds: number;
    /** Then it rests this long before it can open again. */
    readonly restSeconds: number;
    /** The client shows the next weapon of the roll after this time. */
    readonly rollStepSeconds: number;
    /** The weapons that the crate can give. */
    readonly weapons: readonly string[];
  };
}

export const pickups: PickupTuning = pickupData;

for (const id of pickups.luckyCrate.weapons) {
  if (!hasWeapon(id)) throw new Error(`pickups.json: the lucky crate has the unknown weapon "${id}".`);
}
if (pickups.luckyCrate.weapons.length < 2) throw new Error("pickups.json: the lucky crate needs at least two weapons.");

/** ready: the crate can open. rolling: it shows changing weapons. offer: it offers `weapon`. rest: it waits. */
export type CratePhase = "ready" | "rolling" | "offer" | "rest";

/** One item in the world. Plain data: the snapshot sends it without changes. */
export interface WorldItem {
  /** Unique in a match. */
  readonly id: number;
  /**
   * spot: a weapon spot of the level. loose: a dropped or left weapon. crate: a lucky crate.
   * A rule module can add kinds (`ModuleItems`).
   */
  readonly kind: "spot" | "loose" | "crate" | keyof ModuleItems;
  /** The point on the floor. A moving thing of a rule module carries an item that lies on it. */
  position: Vec3;
  readonly yaw: number;
  /** The weapon that lies here. An empty spot and a crate outside its offer have none. */
  weapon?: string;
  /** The weapon of a spot: it comes back when the spot is empty. */
  readonly home?: string;
  /** Crate only. */
  phase?: CratePhase;
  /** The tick at which the life (loose), the wait (empty spot) or the phase (crate) ends. */
  until?: number;
  /** Crate only: the player who opened it. The offer is never the weapon of this player. */
  opener?: number;
}

/** The items at the start of a match: the weapon spots and lucky crates of the level. */
export function levelItems(level: Level): WorldItem[] {
  let id = 0;
  const items: WorldItem[] = [];
  for (const spot of level.weaponSpots ?? []) {
    id += 1;
    items.push({ id, kind: "spot", position: [...spot.position], yaw: spot.yaw, weapon: spot.weapon, home: spot.weapon });
  }
  for (const crate of level.luckyCrates ?? []) {
    id += 1;
    items.push({ id, kind: "crate", position: [...crate.position], yaw: crate.yaw, phase: "ready" });
  }
  return items;
}

/** What `interact` does at an item: take its weapon, open the lucky crate, or the action of a rule module. */
export type ItemAction = "open" | ModuleItems[keyof ModuleItems];
export type ItemOffer = { readonly item: WorldItem; readonly action: "take"; readonly weapon: string } | { readonly item: WorldItem; readonly action: ItemAction };

/** What an item needs to know about the player. */
export type ItemUser = Pick<PlayerState, "x" | "y" | "z" | "yaw" | "weapon"> & Partial<PlayerState>;

/** The rule of a module for an item (`GameModule.itemRule`). first: it comes before each other item. refuse: no offer, with the reason. */
export type ItemRule = { readonly action: ItemAction; readonly first?: boolean } | { readonly refuse: string };

const itemRule = (item: WorldItem, player: ItemUser) => firstOf(modules(), (module) => module.itemRule?.(item, player));

/**
 * The item that `interact` uses now, or undefined. The item must be in reach of the feet. An item with a weapon
 * that the player has is not offered (a swap would change nothing). Of more items, the one nearest to the view direction wins.
 */
export function itemInReach(
  items: readonly WorldItem[],
  player: ItemUser,
): ItemOffer | undefined {
  const forwardX = -Math.sin(player.yaw);
  const forwardZ = -Math.cos(player.yaw);
  let best: ItemOffer | undefined;
  let bestScore = -Infinity;
  for (const item of items) {
    const [x, y, z] = item.position;
    const dx = x - player.x;
    const dz = z - player.z;
    const distance = Math.hypot(dx, dz);
    if (distance > pickups.reachMeters || Math.abs(y - player.y) > pickups.reachHeightMeters) continue;
    let offer: ItemOffer | undefined;
    const rule = itemRule(item, player);
    if (rule) {
      if ("action" in rule) offer = { item, action: rule.action };
    } else if (item.kind === "crate" && item.phase === "ready") offer = { item, action: "open" };
    else if (item.weapon !== undefined && !carries(player, item.weapon) && (item.kind !== "crate" || item.phase === "offer")) {
      offer = { item, action: "take", weapon: item.weapon };
    }
    if (!offer) continue;
    // The facing counts most. The distance breaks a tie.
    const facing = distance < 1e-6 ? 1 : (dx * forwardX + dz * forwardZ) / distance;
    const score = facing - distance * 0.01 + (rule && "first" in rule && rule.first ? 10 : 0);
    if (score > bestScore) {
      bestScore = score;
      best = offer;
    }
  }
  return best;
}

/**
 * Why a trunk with a weapon in reach offers nothing: the player has this weapon already ("same"), or the reason of a
 * rule module. Without this note, an open trunk looks broken.
 */
export function refusedTrunk(items: readonly WorldItem[], player: ItemUser): string | undefined {
  if (itemInReach(items, player)) return undefined;
  const near = items.find(
    ({ kind, weapon, position: [x, y, z] }) =>
      kind === "spot" && weapon !== undefined && Math.hypot(x - player.x, z - player.z) <= pickups.reachMeters && Math.abs(y - player.y) <= pickups.reachHeightMeters,
  );
  if (!near) return undefined;
  const rule = itemRule(near, player);
  return rule && "refuse" in rule ? rule.refuse : "same";
}

/** The weapon that a crate offers at the end of its roll. `roll` is a number from 0 to 1. It never gives `except`. */
export function crateWeapon(roll: number, except?: string): string {
  const choices = pickups.luckyCrate.weapons.filter((id) => id !== except);
  return choices[Math.min(choices.length - 1, Math.floor(roll * choices.length))]!;
}

/** The weapon that a rolling crate shows at a tick (the client view only). */
export function crateRollWeapon(tick: number): string {
  const list = pickups.luckyCrate.weapons;
  const step = Math.max(1, secondsToTicks(pickups.luckyCrate.rollStepSeconds));
  return list[Math.floor(tick / step) % list.length]!;
}
