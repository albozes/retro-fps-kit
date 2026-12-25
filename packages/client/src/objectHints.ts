// What the HUD says about the objects of a level (`objects.ts` in the sim): the same reach rules as the sim.
import { directionFrom, eyePosition, getWeapon, levelObjects, objectInAim, objectInReach, objectKind, objectReady } from "@kit/sim";
import type { Level, ObjectState, PlayerState } from "@kit/sim";
import data from "@game/data/view/objects.json" with { type: "json" };

export interface ObjectText {
  readonly prompt: string;
  readonly waiting?: string;
  readonly missing?: string;
}

export interface ObjectHint {
  /** The interact button does this now. */
  readonly prompt?: string;
  /** A line without a button. */
  readonly note?: string;
}

const texts = data.kinds as Readonly<Record<string, ObjectText | undefined>>;
export const goalWon = data.won;

/** The line for the object in reach of the empty hand, else in the aim of the tool, else the one that needs another tool. */
export function objectHint(level: Level, states: readonly ObjectState[] | undefined, player: PlayerState, look: { readonly yaw: number; readonly pitch: number }): ObjectHint {
  if (!states?.length) return {};
  const all = levelObjects(level);
  const textOf = (index: number) => texts[all[index]!.kind];
  const note = (text: string | undefined): ObjectHint => (text ? { note: text } : {});
  const reached = objectInReach(level, states, player);
  if (reached !== undefined) {
    const prompt = textOf(reached)?.prompt;
    return objectReady(level, states, reached) ? (prompt ? { prompt } : {}) : note(textOf(reached)?.waiting);
  }
  const tool = getWeapon(player.weapon);
  if (tool.effect) {
    const aimed = objectInAim(level, states, tool, eyePosition(player), directionFrom(look.yaw, look.pitch));
    if (aimed !== undefined) {
      if (!objectReady(level, states, aimed)) return note(textOf(aimed)?.waiting);
      const part = Math.floor((100 * states[aimed]!.work) / (objectKind(all[aimed]!.kind).work ?? 1));
      return note(textOf(aimed)?.prompt.replace("{part}", String(part)));
    }
  }
  const near = all.findIndex(({ kind, min, max }, index) => {
    const { accepts } = objectKind(kind);
    // A damage tool works from far away. A tool with an own effect must come near.
    if (states[index]!.done || accepts === "operate" || (accepts === "damage" && !tool.effect)) return false;
    const [dx, dy, dz] = [player.x, player.y, player.z].map((value, axis) => Math.max(min[axis]! - value, 0, value - max[axis]!));
    return Math.hypot(dx!, dz!) <= data.nearMeters && dy! <= data.nearMeters;
  });
  if (near < 0) return {};
  return note(objectKind(all[near]!.kind).accepts === tool.effect ? data.far : textOf(near)?.missing);
}
