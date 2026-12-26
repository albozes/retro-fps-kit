// Items in the world: weapon spots of the level, weapons that guards drop, weapons that a swap leaves behind,
// restoring items (a first aid kit, a potion), and the lucky crate (placeholder name). The sim owns the items. The client draws them and shows the prompt
// with the same `itemInReach` function. Values: `data/pickups.json`.
import { getCharacter, getWeapon, hasWeapon } from "./catalog.ts";
import pickupData from "@game/data/pickups.json" with { type: "json" };
import { secondsToTicks } from "./fixedClock.ts";
import type { Level } from "./level.ts";
import type { Vec3 } from "./math.ts";
import { ammoKind, ammoRoom, carries } from "./tools.ts";
import { firstOf, modules } from "./module.ts";
import type { AmmoKind } from "./tools.ts";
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
  /** The items that give health back (`restore` in a layout). A game without them has no entry. */
  readonly restore?: {
    /** A hurt player uses an item when it is this near to the feet, seen from above. */
    readonly touchMeters: number;
    readonly items: Readonly<Record<string, RestoreItem>>;
  };
  /** The kinds of ammo (`tools.ts`). A game with endless ammo has no entry. */
  readonly ammo?: {
    /** A player takes ammo from a box, and from a weapon that they carry already, when it is this near to the feet. */
    readonly touchMeters: number;
    /** true: a weapon spot that comes back gives ammo again. Without it, a weapon spot gives ammo once. */
    readonly spotRefills?: boolean;
    readonly kinds: Readonly<Record<string, AmmoKind>>;
  };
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

export interface RestoreItem {
  /** How much health it gives. The health never goes over that of the character. */
  readonly health: number;
  /** It comes back after this time. Without it, it is gone until the mission starts again. */
  readonly backAfterSeconds?: number;
  /** A player keeps up to this many for later and uses one with the button `heal`. Without it, a hurt player uses the item at the touch. */
  readonly carry?: number;
}

export const pickups: PickupTuning = pickupData;

export const hasRestoreItem = (id: string): boolean => Object.hasOwn(pickups.restore?.items ?? {}, id);

export function restoreItem(id: string): RestoreItem {
  const item = pickups.restore?.items[id];
  if (!item) throw new Error(`The restoring item "${id}" does not exist. Add it to restore.items in pickups.json.`);
  return item;
}

for (const [id, { health }] of Object.entries(pickups.restore?.items ?? {})) {
  if (!(health > 0)) throw new Error(`pickups.json: restore.items.${id} needs a "health" above 0.`);
}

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
   * spot: a weapon spot of the level. loose: a dropped or left weapon. crate: a lucky crate. restore: it gives health. ammo: an ammo box.
   * A rule module can add kinds (`ModuleItems`).
   */
  readonly kind: "spot" | "loose" | "crate" | "restore" | "ammo" | keyof ModuleItems;
  /** The point on the floor. A moving thing of a rule module carries an item that lies on it. */
  position: Vec3;
  readonly yaw: number;
  /** The weapon that lies here. An empty spot and a crate outside its offer have none. */
  weapon?: string;
  /** Restore only: the id of the restoring item. A used one that comes back has none for that time. */
  restores?: string;
  /** Ammo box only: the kind of ammo. An empty box that comes back has none for that time. */
  ammo?: string;
  /** The rounds in a box or in a dropped weapon. */
  rounds?: number;
  /** Spot only: the weapon lies on a thing of the level, without furniture (`bare` of the spot). */
  readonly bare?: true;
  /** Spot only: the ammo of this place is gone. The weapon has only its magazine, and it gives nothing to a player who has one. */
  spent?: true;
  /** The weapon of a spot, or the restoring item or ammo of its place: it comes back when the place is empty. */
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
    items.push({ id, kind: "spot", position: [...spot.position], yaw: spot.yaw, weapon: spot.weapon, home: spot.weapon, ...(spot.bare ? { bare: true } : {}) });
  }
  for (const crate of level.luckyCrates ?? []) {
    id += 1;
    items.push({ id, kind: "crate", position: [...crate.position], yaw: crate.yaw, phase: "ready" });
  }
  for (const { position, yaw, item } of level.restores ?? []) {
    id += 1;
    items.push({ id, kind: "restore", position: [...position], yaw, restores: item, home: item });
  }
  for (const { position, yaw, ammo } of level.ammoBoxes ?? []) {
    id += 1;
    items.push({ id, kind: "ammo", position: [...position], yaw, ammo, rounds: ammoKind(ammo).box, home: ammo });
  }
  return items;
}

/** The rounds that an item with ammo holds: a box, or a weapon with its magazine and its reserve. */
export function roundsIn({ weapon, rounds, spent }: WorldItem): number {
  if (rounds !== undefined || weapon === undefined) return rounds ?? 0;
  const { magazine, reserve = 0 } = getWeapon(weapon);
  return spent ? magazine : magazine + reserve;
}

/** Tells if a player carries a weapon that fires this kind of ammo. */
const firesAmmo = (player: ItemUser, kind: string): boolean => [player.weapon, ...(player.tools ?? []).map(({ weapon }) => weapon)].some((id) => getWeapon(id).ammo === kind);

/** The kind of ammo that this player gets from an item by touch: from a box for a weapon that the player carries, or from such a weapon. */
function ammoFor(item: WorldItem, player: ItemUser): string | undefined {
  if (item.ammo !== undefined) return firesAmmo(player, item.ammo) ? item.ammo : undefined;
  if (item.weapon === undefined || item.spent || !carries(player, item.weapon) || (item.kind === "crate" && item.phase !== "offer")) return undefined;
  return getWeapon(item.weapon).ammo;
}

/** The ammo that a player touches and has room for. */
export function ammoInTouch(items: readonly WorldItem[], player: ItemUser): { readonly item: WorldItem; readonly ammo: string } | undefined {
  if (!pickups.ammo || !player.alive || !player.reserves) return undefined;
  for (const item of items) {
    const ammo = ammoFor(item, player);
    if (ammo !== undefined && roundsIn(item) > 0 && isNear(item.position, player, pickups.ammo.touchMeters) && ammoRoom(player, ammo) > 0) return { item, ammo };
  }
  return undefined;
}

const isNear = ([x, y, z]: Vec3, player: ItemUser, meters: number): boolean =>
  Math.hypot(x - player.x, z - player.z) <= meters && Math.abs(y - player.y) <= pickups.reachHeightMeters;

const isHurt = ({ character, health }: ItemUser): boolean => character !== undefined && health !== undefined && health < getCharacter(character).health;

/** Tells if the player has room for one more of this item. */
export const canKeep = (player: ItemUser, id: string): boolean => (player.supplies?.[id] ?? 0) < (restoreItem(id).carry ?? 0);

/** The restoring item that a player touches and can keep, or can use now. */
export function restoreInTouch(items: readonly WorldItem[], player: ItemUser): WorldItem | undefined {
  const rule = pickups.restore;
  if (!rule || !player.alive) return undefined;
  return items.find((item) => item.restores !== undefined && isNear(item.position, player, rule.touchMeters) && (canKeep(player, item.restores) || isHurt(player)));
}

/** The kept item that the button `heal` uses now. A healthy player uses none. */
export function supplyToUse(player: ItemUser): string | undefined {
  if (!player.alive || !isHurt(player)) return undefined;
  return Object.entries(player.supplies ?? {}).find(([, count]) => count > 0)?.[0];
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
 * rule module. A restoring item gives nothing to a healthy player ("healthy") or to a healthy player with a full bag ("full"). An ammo box gives nothing to a full reserve ("ammo"), or to a player without a weapon for it ("noWeapon"). Without this note, both look broken.
 */
export function refusedTrunk(items: readonly WorldItem[], player: ItemUser): string | undefined {
  if (itemInReach(items, player)) return undefined;
  if (player.reserves && items.some((item) => {
    const ammo = ammoFor(item, player);
    return ammo !== undefined && item.kind !== "loose" && ammoRoom(player, ammo) === 0 && isNear(item.position, player, pickups.ammo!.touchMeters);
  })) return "ammo";
  if (player.reserves && items.some(({ ammo, position }) => ammo !== undefined && !firesAmmo(player, ammo) && isNear(position, player, pickups.ammo!.touchMeters))) return "noWeapon";
  const near = items.find(({ kind, weapon, position }) => kind === "spot" && weapon !== undefined && isNear(position, player, pickups.reachMeters));
  if (!near) {
    const kit = isHurt(player) ? undefined : items.find(({ restores, position }) => restores !== undefined && !canKeep(player, restores) && isNear(position, player, pickups.restore!.touchMeters));
    return kit && (restoreItem(kit.restores!).carry ? "full" : "healthy");
  }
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
