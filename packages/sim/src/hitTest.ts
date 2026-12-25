import { getCharacter } from "./catalog.ts";
import type { HitZone } from "./catalog.ts";
import tuning from "@game/data/movement.json" with { type: "json" };
import { raycastLevel } from "./level.ts";
import type { Level } from "./level.ts";
import type { Vec3 } from "./math.ts";

export interface Target {
  readonly id: number;
  readonly character: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  /** 0 stands, 1 crouches. A crouch moves the hit zones down. Without it, the target stands. */
  readonly crouch?: number;
}

export interface ZoneHit {
  readonly id: number;
  readonly zone: HitZone;
  readonly distance: number;
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

function raySphere(origin: Vec3, direction: Vec3, center: Vec3, radius: number): number | undefined {
  const offset = minus(origin, center);
  const b = dot(offset, direction);
  const c = dot(offset, offset) - radius * radius;
  const root = b * b - c;
  if (root < 0) return undefined;
  const distance = -b - Math.sqrt(root);
  return distance >= 0 ? distance : undefined;
}

/** Gives the distance to a capsule, or `undefined`. The direction has length 1. */
export function rayCapsule(origin: Vec3, direction: Vec3, from: Vec3, to: Vec3, radius: number): number | undefined {
  const axis = minus(to, from);
  const offset = minus(origin, from);
  const axisLength = dot(axis, axis);
  const alongRay = dot(axis, direction);
  const alongOffset = dot(axis, offset);
  const a = axisLength - alongRay * alongRay;
  if (a > 1e-9) {
    const b = axisLength * dot(offset, direction) - alongOffset * alongRay;
    const c = axisLength * (dot(offset, offset) - radius * radius) - alongOffset * alongOffset;
    const root = b * b - a * c;
    if (root < 0) return undefined;
    const distance = (-b - Math.sqrt(root)) / a;
    const height = alongOffset + distance * alongRay;
    if (height > 0 && height < axisLength) return distance >= 0 ? distance : undefined;
  }
  const ends = [raySphere(origin, direction, from, radius), raySphere(origin, direction, to, radius)];
  const valid = ends.filter((value) => value !== undefined);
  return valid.length > 0 ? Math.min(...valid) : undefined;
}

/** Gives the nearest hit zone on the ray. */
export function raycastTargets(
  targets: Iterable<Target>,
  origin: Vec3,
  direction: Vec3,
  range: number,
): ZoneHit | undefined {
  let nearest: ZoneHit | undefined;
  for (const target of targets) {
    // Turn the ray into character space.
    const sin = Math.sin(target.yaw);
    const cos = Math.cos(target.yaw);
    const turn = (x: number, y: number, z: number): Vec3 => [x * cos - z * sin, y, x * sin + z * cos];
    const localOrigin = turn(origin[0] - target.x, origin[1] - target.y, origin[2] - target.z);
    const localDirection = turn(...direction);
    // A crouch presses the zones down. The radius stays, so the head stays a fair target.
    const scale = 1 + (tuning.crouch.hitZoneScale - 1) * (target.crouch ?? 0);
    const lower = (point: Vec3): Vec3 => [point[0], point[1] * scale, point[2]];
    for (const shape of getCharacter(target.character).hitZones) {
      const distance = rayCapsule(localOrigin, localDirection, lower(shape.from), lower(shape.to), shape.radius);
      if (distance === undefined || distance > (nearest?.distance ?? range)) continue;
      nearest = { id: target.id, zone: shape.zone, distance };
    }
  }
  return nearest;
}

/** Tells if a line from an eye meets one of the targets before a wall of the level. */
export function aimsAtTarget(level: Level, targets: Iterable<Target>, eye: Vec3, direction: Vec3, range: number): boolean {
  return raycastTargets(targets, eye, direction, raycastLevel(level, eye, direction, range) ?? range) !== undefined;
}
