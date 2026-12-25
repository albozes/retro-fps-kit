// The people of a level who do not fight (NPCs): `Level.npcs`, and those of the rule modules. They stand at one place and
// loop a clip. A protected person blocks each shot that would come near it, and the HUD tells the reason. A solid person
// blocks the way. Guards walk past them. The client predicts the player with the same functions, so all of this depends
// only on the level and the player. Players against players do not meet them.
import tuning from "@game/data/npcs.json" with { type: "json" };
import { characterIds, getCharacter, hasCharacter, rankVariants, skinVariants } from "./catalog.ts";
import { raycastLevel } from "./level.ts";
import type { Level } from "./level.ts";
import type { Vec3 } from "./math.ts";
import { modules } from "./module.ts";
import { hasRoom } from "./movement.ts";
import type { PlayerState } from "./player.ts";

export interface LevelNpc {
  readonly name: string;
  /** A character id of `characters.json`. */
  readonly character: string;
  /** The feet. */
  readonly position: Vec3;
  readonly yaw: number;
  /** The clip that the person loops. Without it, "stand" (or "idle", when the model has no "stand"). */
  readonly action?: string;
  /** A calm pose of `view/people.json` with empty hands, in place of a clip. */
  readonly pose?: string;
  /** What the person says when the player comes near, one line after the other. `name`: over the words. "{name}" in a line: the character of the player. */
  readonly talk?: { readonly name: string; readonly lines: readonly string[] };
  /** The people of one group never look the same: a double gets another skin or rank of the characters of the group. */
  readonly group?: string;
  /** A shot of a player that comes within `nearMeters` (0 without it) of the body does not fire. `reason`: a word for the HUD. */
  readonly protect?: { readonly reason: string; readonly nearMeters?: number };
  /** Players do not walk through the person. */
  readonly solid?: boolean;
  /** The person lies crosswise to `yaw`. */
  readonly lying?: boolean;
  readonly bodyRadius?: number;
  readonly bodyHeight?: number;
}

const lists = new WeakMap<Level, Map<string, readonly LevelNpc[]>>();

/** The people of a level that a player with this character meets. */
export function levelNpcs(level: Level, character: string): readonly LevelNpc[] {
  let byCharacter = lists.get(level);
  if (!byCharacter) lists.set(level, (byCharacter = new Map()));
  let list = byCharacter.get(character);
  if (!list) byCharacter.set(character, (list = [...distinctGroups(level.npcs ?? []), ...modules().flatMap((module) => module.npcs?.(level, character) ?? [])]));
  return list;
}

/** The reason of the first protected person near the line of a shot, up to the first wall. `aim` has length 1. */
export function shotAtNpc(level: Level, character: string, eye: Vec3, aim: Vec3, range: number): string | undefined {
  const people = levelNpcs(level, character).filter(({ protect }) => protect);
  if (people.length === 0) return undefined;
  const length = raycastLevel(level, eye, aim, range) ?? range;
  const shot: Vec3 = [aim[0] * length, aim[1] * length, aim[2] * length];
  return people.find(({ position: [x, y, z], yaw, lying, protect, bodyRadius = tuning.bodyRadius, bodyHeight = tuning.bodyHeight }) => {
    const across: Vec3 = [Math.cos(yaw), 0, -Math.sin(yaw)];
    const [from, body]: [Vec3, Vec3] = lying
      ? [[x - (across[0] * bodyHeight) / 2, y + bodyRadius, z - (across[2] * bodyHeight) / 2], [across[0] * bodyHeight, 0, across[2] * bodyHeight]]
      : [[x, y, z], [0, bodyHeight, 0]];
    return segmentDistance(eye, shot, from, body) < (protect!.nearMeters ?? 0) + bodyRadius;
  })?.protect!.reason;
}

/** Moves a player out of a solid person. A wall behind the player stops the move. */
export function keepOffNpcs(player: PlayerState, level: Level): void {
  for (const { solid, position, bodyHeight = tuning.bodyHeight } of levelNpcs(level, player.character)) {
    if (!solid || Math.abs(player.y - position[1]) > bodyHeight) continue;
    const [dx, dz] = [player.x - position[0], player.z - position[2]];
    const distance = Math.hypot(dx, dz);
    if (distance >= tuning.solidMeters) continue;
    const [nx, nz] = distance > 1e-6 ? [dx / distance, dz / distance] : [1, 0];
    const { x, z } = player;
    player.x = position[0] + nx * tuning.solidMeters;
    player.z = position[2] + nz * tuning.solidMeters;
    if (!hasRoom(player, level, player.crouch)) Object.assign(player, { x, z });
  }
}

/** The distance between two line segments, each a start point and a vector. */
export function segmentDistance(p: Vec3, u: Vec3, q: Vec3, v: Vec3): number {
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
  const w: Vec3 = [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
  const [a, b, c, d, e] = [dot(u, u), dot(u, v), dot(v, v), dot(u, w), dot(v, w)];
  const flat = a * c - b * b;
  const s0 = flat < 1e-9 ? 0 : clamp01((b * e - c * d) / flat);
  const t = c < 1e-9 ? 0 : clamp01((b * s0 + e) / c);
  const s = a < 1e-9 ? 0 : clamp01((b * t - d) / a);
  return Math.hypot(w[0] + s * u[0] - t * v[0], w[1] + s * u[1] - t * v[1], w[2] + s * u[2] - t * v[2]);
}

/** The base character of a skin or rank variant. A base character gives itself. */
export function baseCharacter(id: string): string {
  getCharacter(id);
  return characterIds().find((other) => other !== id && (skinVariants(other).includes(id) || rankVariants(other).includes(id))) ?? id;
}

/** The characters of these families: each base character with its skins and ranks, in the order of the data file. No harmless person. */
export function familyPool(characters: readonly string[]): string[] {
  const pool = new Set(characters.map(baseCharacter).flatMap((base) => [...skinVariants(base), ...rankVariants(base)]));
  return [...pool].filter((id) => !getCharacter(id).civilian);
}

/** The people with their own looks: no two of one group are the same character. */
function distinctGroups(people: readonly LevelNpc[]): readonly LevelNpc[] {
  const looks = new Map<LevelNpc, string>();
  for (const group of new Set(people.flatMap(({ group: name }) => name ?? []))) {
    const members = people.filter((person) => person.group === group);
    const characters = members.map(({ character }) => character);
    distinctCharacters(characters, [...new Set([...characters, ...familyPool(characters)])]).forEach((character, index) => looks.set(members[index]!, character));
  }
  return people.map((person) => (looks.has(person) ? { ...person, character: looks.get(person)! } : person));
}

/**
 * Gives each person of a group a character, in the order of `declared` (the characters of the level file).
 * 1. No two people get the same character.
 * 2. A person gets a model that nobody before it has, when the pool has one.
 * 3. Else it gets another skin of the same model.
 * In each step a person keeps its declared character when that is permitted, else it keeps its declared model,
 * else it gets the first permitted character of the pool. It throws when the pool has too few characters.
 */
export function distinctCharacters(declared: readonly string[], pool: readonly string[]): string[] {
  const modelOf = (id: string) => getCharacter(id).model;
  const distinct = [...new Set(pool)];
  if (declared.length > 1 && distinct.length < declared.length) {
    throw new Error(
      `${declared.length} people of one group need ${declared.length} different characters, but the pool has only ${distinct.length} (${distinct.join(", ") || "none"}). Add a skin variant to characters.json.`,
    );
  }
  const used = new Set<string>();
  const usedModels = new Set<string>();
  return declared.map((wanted) => {
    const free = distinct.filter((id) => !used.has(id));
    const freshModel = free.filter((id) => !usedModels.has(modelOf(id)));
    const permitted = freshModel.length > 0 ? freshModel : free;
    const pick = permitted.includes(wanted) ? wanted : (permitted.find((id) => modelOf(id) === modelOf(wanted)) ?? permitted[0]!);
    used.add(pick);
    usedModels.add(modelOf(pick));
    return pick;
  });
}

/** Checks the people of a level file. */
export function checkNpcs(level: Level, fail: (problem: string) => never): void {
  if (level.npcs !== undefined && !Array.isArray(level.npcs)) fail("its people are not a list");
  level.npcs?.forEach(({ name, character, position, yaw, protect, talk }, index) => {
    if (typeof name !== "string" || name === "") fail(`person ${index} has no name`);
    if (!Array.isArray(position) || position.length !== 3 || !position.every((value) => Number.isFinite(value)) || !Number.isFinite(yaw)) fail(`the person "${name}" has a bad place`);
    if (!hasCharacter(character)) fail(`the person "${name}" has the unknown character "${character}"`);
    if (protect !== undefined && typeof protect.reason !== "string") fail(`the person "${name}" is protected without a reason`);
    if (talk !== undefined && (typeof talk.name !== "string" || !Array.isArray(talk.lines) || talk.lines.length === 0 || !talk.lines.every((line: unknown) => typeof line === "string"))) fail(`the talk of the person "${name}" needs a name and lines`);
  });
}
