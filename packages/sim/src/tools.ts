// The tools and weapons that a player carries. A mode says how many (`carry` in modes.json, else in game.json). With 1,
// a new weapon takes the place of the old one, and nothing here runs. With more, each tool has its slot and keeps its
// own ammo. The client predicts the change of the tool with the same function.
import game from "@game/data/game.json" with { type: "json" };
import { getWeapon } from "./catalog.ts";
import { secondsToTicks } from "./fixedClock.ts";
import pickupData from "@game/data/pickups.json" with { type: "json" };
import type { PlayerState } from "./player.ts";

/** One slot. For the tool in the hand, the ammo of now is `PlayerState.ammo`. */
export interface CarriedTool {
  readonly weapon: string;
  readonly ammo: number;
}

/** The highest number of slots: the number keys 1 to 9. */
export const MAX_SLOTS = 9;
/** How many tools a player carries when the mode does not say it. */
export const DEFAULT_CARRY: number = game.carry;

/** One kind of ammo (`ammo.kinds` in pickups.json). */
export interface AmmoKind {
  /** The most rounds in the reserve of a player. The magazines do not count. */
  readonly max: number;
  /** The rounds in a box (`ammo` in a layout). */
  readonly box: number;
  /** An empty box is full again after this time. Without it, it is gone until the mission starts again. */
  readonly backAfterSeconds?: number;
}

const ammoKinds = (pickupData as { readonly ammo?: { readonly kinds: Readonly<Record<string, AmmoKind>> } }).ammo?.kinds ?? {};
export const hasAmmoKind = (id: string): boolean => Object.hasOwn(ammoKinds, id);
export function ammoKind(id: string): AmmoKind {
  if (!hasAmmoKind(id)) throw new Error(`The ammo "${id}" does not exist. Add it to ammo.kinds in pickups.json.`);
  return ammoKinds[id]!;
}

/** The rounds for the next reloads of a weapon. Endless for a weapon without `ammo`, for a bot, and in a mode with `endlessAmmo`. */
export function reserveOf(player: Pick<PlayerState, "reserves">, weapon: string): number {
  const { ammo } = getWeapon(weapon);
  return ammo === undefined || !player.reserves ? Infinity : (player.reserves[ammo] ?? 0);
}

/** How many more rounds of this kind fit. */
export const ammoRoom = (player: Pick<PlayerState, "reserves">, kind: string): number => (player.reserves ? Math.max(0, ammoKind(kind).max - (player.reserves[kind] ?? 0)) : 0);

/** Puts rounds into the reserve. It gives the number that fit. */
export function addAmmo(player: PlayerState, kind: string, rounds: number): number {
  const given = Math.min(rounds, ammoRoom(player, kind));
  if (given > 0) player.reserves = { ...player.reserves, [kind]: (player.reserves![kind] ?? 0) + given };
  return given;
}

/** The end of a reload: the magazine gets what the reserve has. */
export function fillMagazine(player: PlayerState): void {
  const { ammo: kind, magazine } = getWeapon(player.weapon);
  const rounds = Math.min(magazine - player.ammo, reserveOf(player, player.weapon));
  player.ammo += rounds;
  if (kind !== undefined && player.reserves) player.reserves = { ...player.reserves, [kind]: player.reserves[kind]! - rounds };
}

/** A new life never starts without ammo: each carried weapon has at least the reserve that comes with it. */
export function refillReserves(player: PlayerState): void {
  if (!player.reserves) return;
  const reserves: Record<string, number> = { ...player.reserves };
  for (const id of new Set([player.weapon, ...(player.tools ?? []).map(({ weapon }) => weapon)])) {
    const { ammo, reserve = 0 } = getWeapon(id);
    if (ammo !== undefined) reserves[ammo] = Math.max(reserves[ammo] ?? 0, Math.min(reserve, ammoKind(ammo).max));
  }
  player.reserves = reserves;
}

export const fullTool = (weapon: string): CarriedTool => ({ weapon, ammo: getWeapon(weapon).magazine });

/** Tells if a player has this weapon, in the hand or in a slot. */
export function carries(player: Pick<PlayerState, "weapon" | "tools">, weapon: string): boolean {
  return player.weapon === weapon || (player.tools?.some((tool) => tool.weapon === weapon) ?? false);
}

/** Tells if a player can take one more tool without leaving one behind. */
export function hasFreeSlot(player: Pick<PlayerState, "tools" | "carry">): boolean {
  return player.tools !== undefined && player.tools.length < (player.carry ?? 1);
}

/** Takes the tool of a slot into the hand. A reload or a charge ends. */
export function selectTool(player: PlayerState, slot: number): void {
  const next = player.tools?.[slot];
  if (!next || next.weapon === player.weapon) return;
  // A new list: the old one can belong to a snapshot.
  player.tools = player.tools!.map((tool) => (tool.weapon === player.weapon ? { weapon: tool.weapon, ammo: player.ammo } : tool));
  holdTool(player, next);
}

/** Puts a tool into the hand. The slots do not change. */
export function holdTool(player: PlayerState, { weapon, ammo }: CarriedTool): void {
  player.weapon = weapon;
  player.ammo = ammo;
  player.bloom = 0;
  player.reloadTicks = 0;
  player.chargeTicks = 0;
  player.cooldownTicks = secondsToTicks(pickupData.swapSeconds);
}
