import { hasAmmoKind } from "./tools.ts";
import game from "@game/data/game.json" with { type: "json" };
import { levelFiles } from "@game/data/levels.ts";
import { hasCharacter, hasWeapon } from "./catalog.ts";
import { checkGoals } from "./goals.ts";
import type { LevelGoal } from "./goals.ts";
import type { Vec3 } from "./math.ts";
import { checkNpcs } from "./npcs.ts";
import type { LevelNpc } from "./npcs.ts";
import { checkObjects } from "./objects.ts";
import type { LevelObject } from "./objects.ts";
import { modules } from "./module.ts";
import { hasRestoreItem } from "./pickups.ts";

export interface LevelBox {
  readonly kind: string;
  readonly min: Vec3;
  readonly max: Vec3;
  /**
   * The turn of the box around its middle, in radians, counterclockwise from above (like the yaw of a player).
   * `min` and `max` are the sizes before the turn. Curved maps use it (`bend` in `skills/make-level/layout.md`).
   */
  readonly yaw?: number;
  /**
   * The exact outline of a slice of a curved map, from above: [x, z] of the north-west, north-east, south-east and south-west corner.
   * The view draws it. The collision is the turned box, which is a little larger, so it has no gaps.
   */
  readonly corners?: readonly (readonly [number, number])[];
  /** The height of the drawn top, when it differs from `max`: a few millimeters lower, so two tops do not flicker (`tools/levels/unflicker.py`). */
  readonly drawTop?: number;
  /** A plain color (#rrggbb) for the view of a grey level (`tools/levels/greybox.py`). The sim does not use it. */
  readonly color?: string;
  /** The box is in an area with finished art: the model of that area (`Level.parts`) shows it. The sim does not use it. */
  readonly art?: boolean;
  /** The sides (e, w, t, b, s, n) that finished art covers. The game does not draw them. The sim does not use it. */
  readonly covered?: readonly string[];
}

/**
 * Box kinds that hold bodies only: shots and sight lines go through them. "guard": the unseen walls of a
 * moving thing. "border": the unseen walls behind the fences at the edge of a play area. "bars": a railing, a fence or a
 * gate with gaps.
 */
export const BODY_ONLY_KINDS: ReadonlySet<string> = new Set(["guard", "border", "bars"]);

/** An AI enemy spawn (`SPAWN_ENEMY_` in Blender). */
export interface LevelEnemy {
  readonly name: string;
  readonly position: Vec3;
  readonly yaw: number;
  /** A character id of `characters.json`. */
  readonly character: string;
  /** A level actor without AI that loops the clip of this name (the client shows it). The sim does not spawn it. */
  readonly action?: string;
  /** A fighting style of bots.json. Without it, the open view at the post gives the style (`botStyles.ts`). */
  readonly style?: string;
}

/** A weapon spot (`WEAPON_` in Blender): its home weapon lies here and comes back after a swap (`pickups.ts`). */
export interface LevelWeaponSpot {
  readonly name: string;
  readonly position: Vec3;
  readonly yaw: number;
  /** A weapon id of `weapons.json`. */
  readonly weapon: string;
  /** It lies flat on a thing of the level, for example a workbench, without the furniture of a weapon spot. */
  readonly bare?: boolean;
}

/** A lucky crate (placeholder name, `CRATE_` in Blender): it gives a random weapon (`pickups.ts`). */
export interface LevelCrate {
  readonly name: string;
  readonly position: Vec3;
  readonly yaw: number;
}

/** A restoring item (`RESTORE_` in Blender), for example a first aid kit (`pickups.ts`). */
export interface LevelRestore {
  readonly name: string;
  readonly position: Vec3;
  readonly yaw: number;
  /** An id of `restore.items` in pickups.json. */
  readonly item: string;
}

/** An ammo box (`AMMO_` in Blender). */
export interface LevelAmmoBox {
  readonly name: string;
  readonly position: Vec3;
  readonly yaw: number;
  /** An id of `ammo.kinds` in pickups.json. */
  readonly ammo: string;
}

/** A target zone (`ZONE_TARGET_` in Blender), a concealment box (`CONCEAL_`) or a water box (`WATER_`). */
export interface LevelZone {
  readonly name: string;
  readonly min: Vec3;
  readonly max: Vec3;
}

export interface Level {
  /** The level is the set of a film scene (`scene.ts`). */
  readonly film?: true;
  readonly id: string;
  readonly boxes: readonly LevelBox[];
  readonly spawns: readonly { readonly position: Vec3; readonly yaw: number }[];
  /** Missing in a level without enemies. */
  readonly enemies?: readonly LevelEnemy[];
  readonly targets?: readonly LevelZone[];
  /** Doors, machines and other things that a player uses a tool on (`objects.ts`). They are not in `boxes`. */
  readonly objects?: readonly LevelObject[];
  /** People who do not fight (`npcs.ts`). */
  readonly npcs?: readonly LevelNpc[];
  /** What the players must do to win the mission (`goals.ts`). */
  readonly goals?: readonly LevelGoal[];
  /** Weapon spots: a player learns where to get each weapon. */
  readonly weaponSpots?: readonly LevelWeaponSpot[];
  /** Lucky crates (placeholder name). */
  readonly luckyCrates?: readonly LevelCrate[];
  /** Items that give health back. */
  readonly restores?: readonly LevelRestore[];
  readonly ammoBoxes?: readonly LevelAmmoBox[];
  /**
   * Tall plants and other things that hide a player from bots (`CONCEAL_` in Blender). A box blocks bot sight,
   * but not shots and not movement. A crouched player behind or inside it is hidden. A standing head shows over it.
   */
  readonly concealment?: readonly LevelZone[];
  /**
   * Shallow water (`WATER_` in Blender). A grounded body with its feet in a box moves slower, and a human who walks
   * or runs in it makes a splash that guards hear. Water does not stop shots, sight or movement. The walk grid ignores it.
   */
  readonly water?: readonly LevelZone[];
  /** The height of the surface of deep water, in meters. A player who falls in and sinks dies (`drownDepthMeters` in world.json). */
  readonly deepWater?: number;
  /** "layout": the level actors come from `enemies` with an `action`, also when the level has finished parts. Without it, the part models hold them. */
  readonly actors?: "layout";
  /** Hanging lanterns of a grey level. `power` 1 is a normal lantern, `range` is in meters. The sim does not use them. */
  readonly lamps?: readonly { readonly position: Vec3; readonly color: string; readonly power: number; readonly range: number; /** Only the light: no paper lantern shows. */ readonly bare?: boolean; /** The art of a finished area shows the lamp (`LAMP_`): only the light and its glow. */ readonly art?: boolean }[];
  /** Boxes of a grey level that the game draws, without collision (a skeleton overhead). The sim does not use them. */
  readonly decor?: readonly LevelBox[];
  /** A plain sky color (#rrggbb) of a grey level, in place of the painted sky. The sim does not use it. */
  readonly skyColor?: string;
  /** The sky and the light of the level: a name in the `sky.json` of the client. The sim does not use it. */
  readonly sky?: string;
  /** Models of the finished areas of a grey level (`docs/levels/<id>.art.json`). The sim does not use them. */
  readonly parts?: readonly string[];
  /** The script that writes the level file, for a level that does not come from a layout file. The sim does not use it. */
  readonly source?: string;
}

export function isVec3(value: unknown): value is Vec3 {
  return Array.isArray(value) && value.length === 3 && value.every((n) => typeof n === "number" && Number.isFinite(n));
}

/** Checks the form of a level file. A bad file stops the game at once, with the level id in the message. */
export function checkLevel(data: unknown): Level {
  const level = data as Level;
  const fail = (problem: string): never => {
    throw new Error(`The level file "${String(level?.id)}" is bad: ${problem}`);
  };
  if (typeof level?.id !== "string" || level.id === "") fail("it has no id");
  if (!Array.isArray(level.boxes) || level.boxes.length === 0) fail("it has no boxes");
  if (!Array.isArray(level.spawns) || level.spawns.length === 0) fail("it has no spawn points");
  level.boxes.forEach((box, index) => {
    if (typeof box.kind !== "string" || !isVec3(box.min) || !isVec3(box.max)) fail(`box ${index} has a bad form`);
    if (box.min.some((value, axis) => value > box.max[axis]!)) fail(`box ${index} has a minimum above its maximum`);
    if (box.yaw !== undefined && !Number.isFinite(box.yaw)) fail(`box ${index} has a bad yaw`);
  });
  if (level.deepWater !== undefined && !Number.isFinite(level.deepWater)) fail("its deep water has no height");
  level.spawns.forEach((spawn, index) => {
    if (!isVec3(spawn.position) || typeof spawn.yaw !== "number") fail(`spawn ${index} has a bad form`);
  });
  if (level.enemies !== undefined && !Array.isArray(level.enemies)) fail("its enemies are not a list");
  level.enemies?.forEach((enemy, index) => {
    if (!isVec3(enemy.position) || typeof enemy.yaw !== "number") fail(`enemy ${index} has a bad form`);
    if (!hasCharacter(enemy.character)) fail(`enemy ${enemy.name} has the unknown character "${enemy.character}"`);
    if (enemy.action !== undefined && typeof enemy.action !== "string") fail(`enemy ${enemy.name} has a bad action`);
  });
  if (level.targets !== undefined && !Array.isArray(level.targets)) fail("its targets are not a list");
  level.targets?.forEach((zone, index) => {
    if (!isVec3(zone.min) || !isVec3(zone.max)) fail(`target zone ${index} has a bad form`);
  });
  if (level.weaponSpots !== undefined && !Array.isArray(level.weaponSpots)) fail("its weapon spots are not a list");
  level.weaponSpots?.forEach((spot, index) => {
    if (typeof spot.name !== "string" || !isVec3(spot.position) || typeof spot.yaw !== "number") fail(`weapon spot ${index} has a bad form`);
    if (typeof spot.weapon !== "string" || !hasWeapon(spot.weapon)) fail(`weapon spot ${spot.name} has the unknown weapon "${spot.weapon}"`);
  });
  if (level.luckyCrates !== undefined && !Array.isArray(level.luckyCrates)) fail("its lucky crates are not a list");
  level.luckyCrates?.forEach((crate, index) => {
    if (typeof crate.name !== "string" || !isVec3(crate.position) || typeof crate.yaw !== "number") fail(`lucky crate ${index} has a bad form`);
  });
  if (level.restores !== undefined && !Array.isArray(level.restores)) fail("its restoring items are not a list");
  level.restores?.forEach((spot, index) => {
    if (typeof spot.name !== "string" || !isVec3(spot.position) || typeof spot.yaw !== "number") fail(`restoring item ${index} has a bad form`);
    if (typeof spot.item !== "string" || !hasRestoreItem(spot.item)) fail(`${spot.name} is the unknown restoring item "${spot.item}". Add it to restore.items in pickups.json`);
  });
  if (level.ammoBoxes !== undefined && !Array.isArray(level.ammoBoxes)) fail("its ammo boxes are not a list");
  level.ammoBoxes?.forEach((box, index) => {
    if (typeof box.name !== "string" || !isVec3(box.position) || typeof box.yaw !== "number") fail(`ammo box ${index} has a bad form`);
    if (typeof box.ammo !== "string" || !hasAmmoKind(box.ammo)) fail(`${box.name} has the unknown ammo "${box.ammo}". Add it to ammo.kinds in pickups.json`);
  });
  if (level.concealment !== undefined && !Array.isArray(level.concealment)) fail("its concealment is not a list");
  level.concealment?.forEach((zone, index) => {
    if (!isVec3(zone.min) || !isVec3(zone.max)) fail(`concealment box ${index} has a bad form`);
    if (zone.min.some((value: number, axis: number) => value > zone.max[axis]!)) fail(`concealment box ${index} has a minimum above its maximum`);
  });
  if (level.water !== undefined && !Array.isArray(level.water)) fail("its water is not a list");
  level.water?.forEach((zone, index) => {
    if (typeof zone.name !== "string" || !isVec3(zone.min) || !isVec3(zone.max)) fail(`water box ${index} has a bad form`);
    if (zone.min.some((value: number, axis: number) => value > zone.max[axis]!)) fail(`water box ${index} has a minimum above its maximum`);
  });
  for (const module of modules()) module.checkLevel?.(level, fail);
  checkNpcs(level, fail);
  checkObjects(level, fail);
  checkGoals(level, fail);
  return level;
}

/** A point in the frame of a turned box: x and z from the middle of the box, along its own sides. */
export function toBoxFrame(box: LevelBox, x: number, z: number): { x: number; z: number; halfX: number; halfZ: number } {
  const cos = Math.cos(box.yaw ?? 0);
  const sin = Math.sin(box.yaw ?? 0);
  const dx = x - (box.min[0] + box.max[0]) / 2;
  const dz = z - (box.min[2] + box.max[2]) / 2;
  return {
    x: dx * cos - dz * sin,
    z: dx * sin + dz * cos,
    halfX: (box.max[0] - box.min[0]) / 2,
    halfZ: (box.max[2] - box.min[2]) / 2,
  };
}

/**
 * Tells if a body with the half width `half` stands over, under or in the box, seen from above.
 * The body is a square against a straight box. It is a circle against a turned box, so it slides along the wall.
 */
export function coversFromAbove(box: LevelBox, x: number, z: number, half: number): boolean {
  if (!box.yaw) return x + half > box.min[0] && x - half < box.max[0] && z + half > box.min[2] && z - half < box.max[2];
  // Far away: no need for the turn.
  const reach = (box.max[0] - box.min[0] + box.max[2] - box.min[2]) / 2 + half;
  if (Math.abs(x - (box.min[0] + box.max[0]) / 2) >= reach || Math.abs(z - (box.min[2] + box.max[2]) / 2) >= reach) return false;
  const local = toBoxFrame(box, x, z);
  const outX = Math.max(0, Math.abs(local.x) - local.halfX);
  const outZ = Math.max(0, Math.abs(local.z) - local.halfZ);
  return outX * outX + outZ * outZ < half * half;
}

/** The space of a box along the x and z axes: [minX, minZ, maxX, maxZ]. */
export function boxBounds(box: LevelBox): [number, number, number, number] {
  const { min, max, yaw } = box;
  if (!yaw) return [min[0], min[2], max[0], max[2]];
  const cos = Math.abs(Math.cos(yaw));
  const sin = Math.abs(Math.sin(yaw));
  const halfX = ((max[0] - min[0]) * cos + (max[2] - min[2]) * sin) / 2;
  const halfZ = ((max[0] - min[0]) * sin + (max[2] - min[2]) * cos) / 2;
  const x = (min[0] + max[0]) / 2;
  const z = (min[2] + max[2]) / 2;
  return [x - halfX, z - halfZ, x + halfX, z + halfZ];
}

/** Tells if the feet of a body (its position) are in a water box of the level. The box edges count as inside. */
export function feetInWater(level: Level, feet: { readonly x: number; readonly y: number; readonly z: number }): boolean {
  if (level.water === undefined) return false;
  return level.water.some(
    (box) =>
      feet.x >= box.min[0] && feet.x <= box.max[0] &&
      feet.y >= box.min[1] && feet.y <= box.max[1] &&
      feet.z >= box.min[2] && feet.z <= box.max[2],
  );
}

let loaded: Map<string, Level> | undefined;
/** The levels of the game. The first use checks all level files: at that time, the rule modules of the game exist. */
const levels = (): Map<string, Level> => (loaded ??= new Map(levelFiles.map((data) => checkLevel(data)).map((level) => [level.id, level])));

/** The level without a launch flag (`defaultLevel` in game.json). */
export const DEFAULT_LEVEL: string = game.defaultLevel;

export function hasLevel(id: string): boolean {
  return levels().has(id);
}

export function levelIds(): string[] {
  return [...levels().keys()];
}

export function getLevel(id: string): Level {
  const level = levels().get(id);
  if (!level) throw new Error(`The level "${id}" does not exist.`);
  return level;
}

/** Gives the distance to the first box on the ray, or `undefined`. The direction has length 1. */
export function raycastLevel(level: Level, origin: Vec3, direction: Vec3, range: number): number | undefined {
  return raycastBoxes(level.boxes, origin, direction, range);
}

/**
 * Gives the distance to the first box on the ray, or `undefined`. The direction has length 1. The boxes of the kinds
 * in `BODY_ONLY_KINDS` hold bodies only: shots and sight lines go through them.
 */
export function raycastBoxes(
  boxes: readonly { readonly kind?: string; readonly min: Vec3; readonly max: Vec3; readonly yaw?: number }[],
  worldOrigin: Vec3,
  worldDirection: Vec3,
  range: number,
): number | undefined {
  let nearest: number | undefined;
  for (const box of boxes) {
    if (box.kind !== undefined && BODY_ONLY_KINDS.has(box.kind)) continue;
    let enter = 0;
    let leave = nearest ?? range;
    let origin = worldOrigin;
    let direction = worldDirection;
    if (box.yaw) {
      // The ray turns into the frame of the box. The distances stay the same.
      const cos = Math.cos(box.yaw);
      const sin = Math.sin(box.yaw);
      const x = (box.min[0] + box.max[0]) / 2;
      const z = (box.min[2] + box.max[2]) / 2;
      const dx = worldOrigin[0] - x;
      const dz = worldOrigin[2] - z;
      origin = [x + dx * cos - dz * sin, worldOrigin[1], z + dx * sin + dz * cos];
      direction = [worldDirection[0] * cos - worldDirection[2] * sin, worldDirection[1], worldDirection[0] * sin + worldDirection[2] * cos];
    }
    for (const axis of [0, 1, 2] as const) {
      const speed = direction[axis];
      if (Math.abs(speed) < 1e-12) {
        if (origin[axis] < box.min[axis] || origin[axis] > box.max[axis]) leave = -1;
        continue;
      }
      const a = (box.min[axis] - origin[axis]) / speed;
      const b = (box.max[axis] - origin[axis]) / speed;
      enter = Math.max(enter, Math.min(a, b));
      leave = Math.min(leave, Math.max(a, b));
    }
    if (enter <= leave) nearest = enter;
  }
  return nearest;
}
