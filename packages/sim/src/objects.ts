// The objects of a level that a player uses a tool on: a door, a generator, a cage. Each kind says which effect it
// accepts and how much work it needs (`game/data/objects.json`). The empty hand has the effect "operate" (the interact
// button). Each other effect is a word that a tool in the hand has too (`effect` in weapons.json), so a new effect
// needs no code. The state of the objects is for all players, and it stays until the next mission.
// The client uses the same functions for the prompts and for the prediction.
import data from "@game/data/objects.json" with { type: "json" };
import { raycastBoxes, raycastLevel } from "./level.ts";
import type { Level, LevelBox } from "./level.ts";
import type { Vec3 } from "./math.ts";
import { modules } from "./module.ts";

export interface ObjectKind {
  readonly accepts: string;
  /** How much it needs: presses, seconds or health. For `auto`, the seconds that it takes after its `needs` are done. */
  readonly work?: number;
  /** For `operate` with more than one press: the next press counts only after this time, for example one stroke of a pump. */
  readonly pauseSeconds?: number;
  readonly blocks?: "closed" | "always";
  readonly reachMeters?: number;
  readonly reachHeightMeters?: number;
}

/** An object of a level (`Level.objects`). A rule module can make more of them from its own level fields. */
export interface LevelObject {
  /** Unique in the level. */
  readonly id: string;
  /** A kind of `objects.json`. */
  readonly kind: string;
  /** The space of the object: a player reaches it from each side, and a shot or a tool meets it here. */
  readonly min: Vec3;
  readonly max: Vec3;
  /** The ids of other objects that must be done first, for example the generator of a door. */
  readonly needs?: readonly string[];
  /** So many of `needs` are enough, for example 2 of 3 in any order. Without it, all. */
  readonly needsAny?: number;
}

/** The state of one object. Plain data: the snapshot sends it in the order of `levelObjects`. */
export interface ObjectState {
  readonly done: boolean;
  /** The work so far, up to `work` of the kind. */
  readonly work: number;
}

type Body = { readonly x: number; readonly y: number; readonly z: number };

/** A line that ends on the face of a solid object can stop this little before it. */
const FACE_METERS = 0.05;

const kinds = data.kinds as Readonly<Record<string, ObjectKind>>;
/** The effect of the empty hand. */
export const OPERATE = "operate";
/** An object with this effect needs no player: it is done as soon as all objects that it `needs` are done, or `work` seconds later. */
export const AUTO = "auto";

export function hasObjectKind(kind: string): boolean {
  return Object.hasOwn(kinds, kind);
}

export function objectKind(kind: string): ObjectKind {
  const found = kinds[kind];
  if (!found) throw new Error(`objects.json has no kind "${kind}".`);
  return found;
}

const lists = new WeakMap<Level, readonly LevelObject[]>();

/** All objects of a level: its own, then those of the rule modules. */
export function levelObjects(level: Level): readonly LevelObject[] {
  let list = lists.get(level);
  if (!list) lists.set(level, (list = [...(level.objects ?? []), ...modules().flatMap((module) => module.objects?.(level) ?? [])]));
  return list;
}

export function newObjects(level: Level): ObjectState[] {
  return levelObjects(level).map(() => ({ done: false, work: 0 }));
}

/** The done objects of one kind, in the order of the level. Undefined in a level without this kind. */
export function doneOfKind(level: Level, states: readonly ObjectState[] | undefined, kind: string): boolean[] | undefined {
  const done = levelObjects(level).flatMap((object, index) => (object.kind === kind ? [states?.[index]?.done ?? false] : []));
  return done.length > 0 ? done : undefined;
}

/** Tells if the object with this id is done. */
export function objectDone(level: Level, states: readonly ObjectState[], id: string): boolean {
  return states[levelObjects(level).findIndex((object) => object.id === id)]?.done ?? false;
}

/** Tells if an object takes work now: it is not done, and all objects that it needs are done. */
export function objectReady(level: Level, states: readonly ObjectState[], index: number): boolean {
  const { needs = [], needsAny = needs.length } = levelObjects(level)[index]!;
  return !states[index]?.done && needs.filter((id) => objectDone(level, states, id)).length >= needsAny;
}

/** The state of an object after some more work. */
export function workOn(kind: string, state: ObjectState, amount: number): ObjectState {
  const needed = objectKind(kind).work ?? 0;
  const work = Math.min(needed, state.work + amount);
  // The sum of many ticks is not exact.
  return { done: work >= needed - 1e-6, work };
}

/**
 * The index of the object that the interact button uses, or undefined: the nearest one in reach that is not done. One
 * that is ready comes before one that still needs another object. The caller asks `objectReady`.
 */
export function objectInReach(level: Level, states: readonly ObjectState[] | undefined, body: Body): number | undefined {
  if (!states) return undefined;
  let best: number | undefined;
  let bestScore = Infinity;
  levelObjects(level).forEach(({ kind, min, max }, index) => {
    const { accepts, reachMeters = 0, reachHeightMeters = 0 } = objectKind(kind);
    if (accepts !== OPERATE || states[index]?.done) return;
    if (body.y < min[1] - reachHeightMeters || body.y > max[1]) return;
    const distance = Math.hypot(Math.max(min[0] - body.x, 0, body.x - max[0]), Math.max(min[2] - body.z, 0, body.z - max[2]));
    if (distance > reachMeters) return;
    const score = distance + (objectReady(level, states, index) ? 0 : 1000);
    if (score < bestScore) [best, bestScore] = [index, score];
  });
  return best;
}

export interface ToolReach {
  readonly effect?: string;
  readonly range: number;
  readonly flash?: { readonly halfAngleDegrees: number };
}

/**
 * The index of the object that a tool in the hand works on, or undefined. The object accepts the effect of the tool and
 * is not done. A tool with `flash` meets each object in its picture with a free line, and the one nearest to the middle
 * counts. Each other tool meets the first object on the line of the aim. A body at `limit` meters stops the line.
 * `level` has the solid objects in its boxes.
 */
export function objectInAim(level: Level, states: readonly ObjectState[] | undefined, tool: ToolReach, eye: Vec3, aim: Vec3, limit = Infinity): number | undefined {
  if (!states?.length) return undefined;
  let best: number | undefined;
  let bestScore = Infinity;
  levelObjects(level).forEach(({ kind, min, max }, index) => {
    if (states[index]?.done || objectKind(kind).accepts !== (tool.effect ?? "damage")) return;
    const middle: Vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
    const way: Vec3 = [middle[0] - eye[0], middle[1] - eye[1], middle[2] - eye[2]];
    const length = Math.hypot(...way) || 1;
    const line: Vec3 = tool.flash ? [way[0] / length, way[1] / length, way[2] / length] : aim;
    const distance = raycastBoxes([{ min, max }], eye, line, tool.flash ? tool.range : Math.min(tool.range, limit));
    if (distance === undefined || (raycastLevel(level, eye, line, distance) ?? Infinity) < distance - FACE_METERS) return;
    const off = 1 - (line[0] * aim[0] + line[1] * aim[1] + line[2] * aim[2]);
    if (tool.flash && 1 - off < Math.cos((tool.flash.halfAngleDegrees * Math.PI) / 180)) return;
    const score = tool.flash ? off : distance;
    if (score < bestScore) [best, bestScore] = [index, score];
  });
  return best;
}

/** The collision boxes of the objects that block now. Without states, all objects are new. */
export function solidObjects(level: Level, states: readonly ObjectState[] = []): LevelBox[] {
  return levelObjects(level).flatMap(({ kind, min, max }, index) => {
    const { blocks } = objectKind(kind);
    return blocks === "always" || (blocks === "closed" && !states[index]?.done) ? [{ kind: "wall", min, max }] : [];
  });
}

export interface ObjectLevel {
  /** The level with its solid objects in it. */
  readonly level: Level;
  place(states: readonly ObjectState[]): void;
}

/** A level whose boxes follow the state of its objects. A level without solid objects stays the same object. */
export function objectLevel(base: Level): ObjectLevel {
  if (solidObjects(base).length === 0) return { level: base, place: () => {} };
  let boxes: readonly LevelBox[] = [...base.boxes, ...solidObjects(base)];
  let placed = doneKey(newObjects(base));
  const level = Object.create(base, { boxes: { get: () => boxes } }) as Level;
  return {
    level,
    place(states) {
      const key = doneKey(states);
      if (key === placed) return;
      placed = key;
      boxes = [...base.boxes, ...solidObjects(base, states)];
    },
  };
}

/** The same text for the same done objects. */
export function doneKey(states: readonly ObjectState[]): string {
  return states.map(({ done }) => (done ? "1" : "0")).join("");
}

/** Checks the objects of a level file. */
export function checkObjects(level: Level, fail: (problem: string) => never): void {
  if (level.objects !== undefined && !Array.isArray(level.objects)) fail("its objects are not a list");
  const all = levelObjects(level);
  const ids = all.map(({ id }) => id);
  all.forEach(({ id, kind, min, max, needs, needsAny }, index) => {
    if (typeof id !== "string" || id === "") fail(`object ${index} has no id`);
    if (ids.indexOf(id) !== index) fail(`the object id "${id}" shows two times`);
    if (!hasObjectKind(kind)) fail(`the object "${id}" has the unknown kind "${kind}"`);
    const points = [min, max].every((point) => Array.isArray(point) && point.length === 3 && point.every((value) => Number.isFinite(value)));
    if (!points || min.some((value, axis) => value > max[axis]!)) fail(`the object "${id}" has a bad box`);
    if (objectKind(kind).accepts === AUTO && !needs?.length) fail(`the object "${id}" of the kind "${kind}" opens by itself, so it must say what it needs`);
    if (needsAny !== undefined && !(Number.isInteger(needsAny) && needsAny >= 1 && needsAny <= (needs?.length ?? 0))) fail(`the object "${id}" needs any ${needsAny} of ${needs?.length ?? 0} objects`);
    for (const need of needs ?? []) if (!ids.includes(need) || need === id) fail(`the object "${id}" needs "${need}", which is not another object of the level`);
  });
}
