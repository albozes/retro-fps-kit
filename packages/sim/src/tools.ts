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
