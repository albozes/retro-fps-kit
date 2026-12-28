// What the HUD says about the objects of a level (`objects.ts` in the sim): the same reach rules as the sim.
import { AUTO, aimAngles, aimOrigin, directionFrom, getWeapon, levelObjects, objectInAim, objectInReach, objectKind, objectReady } from "@kit/sim";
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
  /** The tool in the hand can work here now. */
  readonly works?: boolean;
  /** How much of the work at this object is done, 0 to 1. */
  readonly part?: number;
}

const texts = data.kinds as Readonly<Record<string, ObjectText | undefined>>;
export const goalWon = data.won;
/** The line for a tool that the player carries, but not in the hand. */
const carriedText = (data as { readonly carried?: string }).carried ?? "Switch to: {tool}";

/** `{done}` and `{all}` in a prompt: the presses so far, and how many it needs. */
const counted = (text: string, done: number, all = 1): string => text.replace("{done}", String(Math.floor(done))).replace("{all}", String(all));

/** The line for the object in reach of the empty hand, else in the aim of the tool, else the one that needs another tool. */
export function objectHint(level: Level, states: readonly ObjectState[] | undefined, player: PlayerState, look: { readonly yaw: number; readonly pitch: number }): ObjectHint {
  if (!states?.length) return {};
  const all = levelObjects(level);
  const textOf = (index: number) => texts[all[index]!.kind];
  const note = (text: string | undefined): ObjectHint => (text ? { note: text } : {});
  const reached = objectInReach(level, states, player);
  if (reached !== undefined) {
    const prompt = textOf(reached)?.prompt;
    if (!objectReady(level, states, reached)) return note(textOf(reached)?.waiting);
    const { work } = objectKind(all[reached]!.kind);
    return prompt ? { prompt: counted(prompt, states[reached]!.work, work), ...(work ? { part: states[reached]!.work / work } : {}) } : {};
  }
  const tool = getWeapon(player.weapon);
  if (tool.effect) {
    const aim = player.hand ? aimAngles(player) : look;
    const aimed = objectInAim(level, states, tool, aimOrigin(player, level), directionFrom(aim.yaw, aim.pitch));
    if (aimed !== undefined) {
      if (!objectReady(level, states, aimed)) return note(textOf(aimed)?.waiting);
      const part = states[aimed]!.work / (objectKind(all[aimed]!.kind).work ?? 1);
      return { ...note(textOf(aimed)?.prompt.replace("{part}", String(Math.floor(100 * part)))), works: true, part };
    }
  }
  const isNear = ({ kind, min, max }: (typeof all)[number], index: number): boolean => {
    const { accepts } = objectKind(kind);
    // A damage tool works from far away. A tool with an own effect must come near.
    if (states[index]!.done || accepts === AUTO || accepts === "operate" || (accepts === "damage" && !tool.effect)) return false;
    const [dx, dy, dz] = [player.x, player.y, player.z].map((value, axis) => Math.max(min[axis]! - value, 0, value - max[axis]!));
    return Math.hypot(dx!, dz!) <= data.nearMeters && dy! <= data.nearMeters;
  };
  // An object that is ready comes before one that still waits for another.
  const ready = all.findIndex((object, index) => isNear(object, index) && objectReady(level, states, index));
  const near = ready >= 0 ? ready : all.findIndex(isNear);
  if (near < 0) return {};
  if (ready < 0) return note(textOf(near)?.waiting);
  const { accepts } = objectKind(all[near]!.kind);
  if (accepts === tool.effect) return note(data.far);
  // The right tool is in another slot. "You need a wrench" is wrong then.
  const carried = player.tools?.find(({ weapon }) => (getWeapon(weapon).effect ?? "damage") === accepts);
  return note(carried ? carriedText.replace("{tool}", getWeapon(carried.weapon).displayName) : textOf(near)?.missing);
}
