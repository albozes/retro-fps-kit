// The places of the dirt at wall feet and of the small debris (view/groundDirt.ts draws them). One rule for all maps:
// it reads only the collision boxes of a level and the values of game/data/view/groundDirt.json. No three.js, so a unit test can
// check each level. All random numbers come from the place itself: a change in one room does not move the dirt elsewhere.

import { BODY_ONLY_KINDS } from "@kit/sim";
import type { Level, LevelBox, Vec3 } from "@kit/sim";
import data from "@game/data/view/groundDirt.json" with { type: "json" };

type Pair = readonly [number, number];

interface Look {
  readonly strips: Readonly<Record<string, number>>;
  readonly amount: number;
  readonly depth: Pair;
  readonly alpha: number;
  readonly tint: string;
  /** The strength of the tint. More than 1 for a dark floor at night. */
  readonly light: number;
  /** How far the drawn baseboard or plinth stands in front of the collision wall. */
  readonly trim: number;
  readonly perMeter: number;
  readonly spread: number;
  readonly pieces: Readonly<Record<string, number>>;
}

interface Zone {
  readonly name: string;
  readonly look: string;
  /** West, north, east, south. */
  readonly area: readonly [number, number, number, number];
  readonly floors?: Pair;
}

interface LevelRule {
  readonly inside: string;
  readonly outside: string;
  readonly onlyZones?: boolean;
  readonly zones?: readonly Zone[];
  /** Places (x and z) of objects that hang clear of the floor, for example nets on a rack. They have no wall foot. */
  readonly hanging?: readonly Pair[];
}

interface PieceKind {
  readonly cells: readonly number[];
  readonly shape: "sheet" | "chip";
  readonly size: Pair;
  readonly high: Pair;
}

/** A strip of dirt on the floor. Its dense side lies at the wall. */
export interface DirtStrip {
  /** The start of the dense side, at the wall foot. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** The direction along the wall and the direction away from it (x and z). */
  readonly along: Pair;
  readonly out: Pair;
  readonly length: number;
  /** The whole width from the wall, and the first part of it with full dirt (it can lie under a baseboard). */
  readonly depth: number;
  readonly trim: number;
  /** How far the dirt goes on under a low object, where it fades. A round barrel is smaller than its box. */
  readonly under: number;
  /** The width at even steps along the strip, as a share of `depth`: an uneven edge. */
  readonly edge: readonly number[];
  /** The row of the atlas, and the part of it from start to end. */
  readonly row: number;
  readonly u: Pair;
  readonly alpha: number;
  /** The share of `alpha` at the start and at the end: 0 fades out, 1 goes on into a corner. */
  readonly ends: Pair;
  readonly tint: string;
  readonly light: number;
}

export interface DirtPiece {
  readonly kind: string;
  readonly shape: "sheet" | "chip";
  readonly cell: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly size: number;
  readonly high: number;
  readonly tint: string;
  readonly light: number;
  readonly seed: number;
}

export interface DirtPlan {
  readonly strips: readonly DirtStrip[];
  readonly pieces: readonly DirtPiece[];
}

/** The triangles of each shape (groundDirt.ts builds them). */
export const DIRT_TRIANGLES = { sheet: 4, chip: 10 } as const;
/** A strip with a wide trim has a second band of full dirt up to the drawn baseboard. A strip at an object has it too. */
export const hasBand = ({ trim, under }: DirtStrip): boolean => trim > 0.05 || under > 0;
export const stripTriangles = (strip: DirtStrip): number => (strip.edge.length - 1) * (hasBand(strip) ? 4 : 2);

const { rule, doorway, budget } = data;
const looks = data.looks as unknown as Record<string, Look>;
const kinds = data.pieces as unknown as Record<string, PieceKind>;
const levels = data.levels as unknown as Record<string, LevelRule | undefined>;

/** A height difference that counts as the same floor. */
const SAME = 0.006;
const BIN = 1;
/** A sheet is about as wide as long. The space test uses this share of the size on each side. */
const HALF = 0.55;

/** A random number from 0 to 1 for a place and a purpose. */
function chance(x: number, y: number, z: number, purpose: number): number {
  let h = Math.imul(Math.round(x * 100) ^ (data.seed * 7919), 0x85ebca6b) ^ Math.imul(Math.round(z * 100) + 31, 0xc2b2ae35);
  h ^= Math.imul(Math.round(y * 20) + 17, 0x27d4eb2f) ^ Math.imul(purpose + 1, 0x165667b1);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth noise from 0 to 1. */
function noise(x: number, y: number, z: number): number {
  const [gx, gz] = [x / rule.noiseMeters, z / rule.noiseMeters];
  const [ix, iz] = [Math.floor(gx), Math.floor(gz)];
  const ease = (t: number) => t * t * (3 - 2 * t);
  const [fx, fz] = [ease(gx - ix), ease(gz - iz)];
  const at = (a: number, b: number) => chance(ix + a, y, iz + b, 90);
  return (at(0, 0) * (1 - fx) + at(1, 0) * fx) * (1 - fz) + (at(0, 1) * (1 - fx) + at(1, 1) * fx) * fz;
}

const between = ([low, high]: Pair, t: number) => low + (high - low) * t;

function pick(shares: Readonly<Record<string, number>>, t: number): string | undefined {
  const all = Object.entries(shares);
  let rest = t * all.reduce((sum, [, share]) => sum + share, 0);
  for (const [name, share] of all) if ((rest -= share) < 0) return name;
  return all.at(-1)?.[0];
}

interface Body {
  readonly low: number;
  readonly top: number;
  /** The outline from above: north-west, north-east, south-east, south-west. */
  readonly ring: readonly Pair[];
  /** The four sides as planes: x and z of the direction to the inside, and the offset. */
  readonly planes: Float64Array;
}

/** The drawn outline of a box from above. The collision of a slice of a curved map is a little larger than it. */
function ringOf({ min, max, yaw, corners }: LevelBox): readonly Pair[] {
  if (corners) return corners;
  const [cx, cz, hx, hz] = [(min[0] + max[0]) / 2, (min[2] + max[2]) / 2, (max[0] - min[0]) / 2, (max[2] - min[2]) / 2];
  const [cos, sin] = [Math.cos(yaw ?? 0), Math.sin(yaw ?? 0)];
  return ([[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]] as const).map(([x, z]) => [cx + x * cos + z * sin, cz - x * sin + z * cos]);
}

function planesOf(ring: readonly Pair[]): Float64Array {
  const planes = new Float64Array(12);
  ring.forEach(([ax, az], i) => {
    const [bx, bz] = ring[(i + 1) % 4]!;
    const length = Math.hypot(bx - ax, bz - az) || 1;
    const [nx, nz] = [-(bz - az) / length, (bx - ax) / length];
    planes.set([nx, nz, -(nx * ax + nz * az)], i * 3);
  });
  return planes;
}

/** Tells if a point is in a body from above, or at most `margin` outside of it. */
function covers({ planes: p }: Body, x: number, z: number, margin: number): boolean {
  return p[0]! * x + p[1]! * z + p[2]! >= -margin && p[3]! * x + p[4]! * z + p[5]! >= -margin &&
    p[6]! * x + p[7]! * z + p[8]! >= -margin && p[9]! * x + p[10]! * z + p[11]! >= -margin;
}

/** The floors and walls of a level, for tests of single points. */
export class DirtGround {
  private readonly bins = new Map<number, Body[]>();
  private readonly level: Level;
  readonly bodies: Body[] = [];
  private walked = false;
  private readonly reached = new Set<number>();

  constructor(level: Level, area?: readonly number[]) {
    this.level = level;
    for (const box of level.boxes) {
      if (BODY_ONLY_KINDS.has(box.kind) || box.kind === "bars") continue;
      const ring = ringOf(box);
      let [west, north, east, south] = [0, 1].flatMap((far) => [0, 1].map((axis) => (far ? Math.max : Math.min)(...ring.map((p) => p[axis]!)))) as [number, number, number, number];
      if (area) {
        [west, north, east, south] = [Math.max(west, area[0]!), Math.max(north, area[1]!), Math.min(east, area[2]!), Math.min(south, area[3]!)];
        if (west > east || north > south) continue;
      }
      const body: Body = { low: box.min[1], top: box.drawTop ?? box.max[1], ring, planes: planesOf(ring) };
      this.bodies.push(body);
      for (let i = Math.floor(west / BIN); i <= Math.floor(east / BIN); i += 1) {
        for (let k = Math.floor(north / BIN); k <= Math.floor(south / BIN); k += 1) {
          const list = this.bins.get(i * 65536 + k);
          if (list) list.push(body);
          else this.bins.set(i * 65536 + k, [body]);
        }
      }
    }
  }

  private bin(x: number, z: number): readonly Body[] {
    return this.bins.get(Math.floor(x / BIN) * 65536 + Math.floor(z / BIN)) ?? [];
  }

  /** Tells if a wall or an object stands on the floor `y` at this point. */
  blocked(x: number, y: number, z: number): boolean {
    for (const body of this.bin(x, z)) if (body.low < y + 0.3 && body.top > y + 0.02 && covers(body, x, z, -0.001)) return true;
    return false;
  }

  /** Tells if the floor `y` is under this point, with free space above it. */
  floor(x: number, y: number, z: number): boolean {
    let found = false;
    for (const body of this.bin(x, z)) {
      if (Math.abs(body.top - y) <= SAME) found ||= covers(body, x, z, 0.003);
      else if (body.low < y + 0.3 && body.top > y + 0.02 && covers(body, x, z, -0.001)) return false;
    }
    return found && !this.wet(x, y, z);
  }

  wet(x: number, y: number, z: number): boolean {
    if (this.level.deepWater !== undefined && y < this.level.deepWater + 0.05) return true;
    return (this.level.water ?? []).some(({ min, max }) => x > min[0] - 0.1 && x < max[0] + 0.1 && z > min[2] - 0.1 && z < max[2] + 0.1 && y > min[1] - 0.5 && y < max[1]);
  }

  /** The floors at a point with room for a body, from low to high. */
  floors(x: number, z: number): number[] {
    const near: Body[] = [];
    for (const body of this.bin(x, z)) if (covers(body, x, z, 0.003)) near.push(body);
    const tops: number[] = [];
    for (const { top } of near) {
      if (!tops.includes(top) && !near.some((body) => body.low < top + rule.headroom && body.top > top + SAME)) tops.push(top);
    }
    return tops.length > 1 ? tops.sort((a, b) => a - b) : tops;
  }

  /** The lowest underside above a point, over the height `y`. */
  ceiling(x: number, y: number, z: number): number {
    let least = Infinity;
    for (const body of this.bin(x, z)) if (body.low > y + 0.3 && body.low < least && covers(body, x, z, 0)) least = body.low;
    return least;
  }

  /** Tells if a point is in a doorway: a lintel is above, and two opposite sides of it are higher. */
  underLintel(x: number, y: number, z: number): boolean {
    const low = this.ceiling(x, y, z) - y;
    if (low < doorway.lintel[0]! || low > doorway.lintel[1]!) return false;
    const wall = (px: number, pz: number) => this.blocked(px, y + doorway.lintel[0]! - 0.3, pz);
    // The posts of the doorway stand on the other two sides. An object that hangs over a crate has none.
    const post = (dx: number, dz: number) => [0.2, 0.5, 0.8, 1.1, 1.4, 1.7, 2, 2.3].some((d) => wall(x + dx * d, z + dz * d));
    return [[1, 0], [0, 1], [0.7, 0.7], [0.7, -0.7]].some(([ax, az]) => {
      if (!post(-az!, ax!) || !post(az!, -ax!)) return false;
      // A crate on that side does not count, a wall does.
      return [-1, 1].every((way) => doorway.reach.some((far) => {
        const [px, pz] = [x + ax! * far * way, z + az! * far * way];
        return !wall(px, pz) && this.ceiling(px, y, pz) - y > low + 0.3;
      }));
    });
  }

  /** Tells if a point is in a doorway or directly in front of it. */
  atDoor(x: number, y: number, z: number): boolean {
    const m = doorway.margin;
    return [[0, 0], [m, 0], [-m, 0], [0, m], [0, -m]].some(([dx, dz]) => this.underLintel(x + dx!, y, z + dz!));
  }

  private cellKey(i: number, y: number, k: number): number {
    return ((i + 4096) * 16384 + (k + 8192)) * 4096 + Math.round((y + 100) * 10);
  }

  /** Finds the floors that a player can reach from the starts, weapons and guards. Roof tops get no dirt. */
  walk(): void {
    this.walked = true;
    const { reachCell: cell, stepUp, dropDown } = rule;
    const starts = [this.level.spawns, this.level.weaponSpots ?? [], this.level.luckyCrates ?? [], this.level.enemies ?? []].flat();
    const columns = new Map<number, number[]>();
    const open: [number, number, number][] = [];
    const enter = (i: number, k: number, from: number): void => {
      const key = (i + 4096) * 16384 + (k + 8192);
      let tops = columns.get(key);
      if (!tops) columns.set(key, (tops = this.floors((i + 0.5) * cell, (k + 0.5) * cell)));
      const y = tops.findLast((top) => top <= from + stepUp);
      if (y === undefined || y < from - dropDown) return;
      const node = this.cellKey(i, y, k);
      if (this.reached.has(node)) return;
      this.reached.add(node);
      open.push([i, y, k]);
    };
    for (const { position } of starts) enter(Math.floor(position[0] / cell), Math.floor(position[2] / cell), position[1]);
    for (let next = open.pop(); next; next = open.pop()) {
      const [i, y, k] = next;
      enter(i + 1, k, y);
      enter(i - 1, k, y);
      enter(i, k + 1, y);
      enter(i, k - 1, y);
    }
  }

  /** Tells if a player can come near this point of the floor `y`. */
  near(x: number, y: number, z: number): boolean {
    if (!this.walked) return true;
    const [i, k] = [Math.floor(x / rule.reachCell), Math.floor(z / rule.reachCell)];
    for (let a = -1; a <= 1; a += 1) for (let b = -1; b <= 1; b += 1) if (this.reached.has(this.cellKey(i + a, y, k + b))) return true;
    return false;
  }
}

/** A step of a wall foot that can get dirt. */
interface Foot {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** The place along the wall line. */
  readonly s: number;
  readonly half: number;
  readonly along: Pair;
  readonly out: Pair;
  readonly look: Look;
  /** The wall is an object (a crate, a barrel, a case, a hanging net), not a part of the building. */
  readonly object: boolean;
  readonly under: number;
  /** How dirty it is, 0 to 1. A clean step has 0. */
  readonly dirt: number;
  /** An inner corner before and after this step. */
  readonly corners: readonly [boolean, boolean];
}

/** The look at a point, or nothing. */
function lookAt(levelRule: LevelRule, ground: DirtGround, x: number, y: number, z: number): Look | undefined {
  const zone = levelRule.zones?.find(({ area, floors }) => x >= area[0] && z >= area[1] && x <= area[2] && z <= area[3] && (!floors || (y >= floors[0] && y <= floors[1])));
  if (!zone && levelRule.onlyZones) return undefined;
  const name = zone?.look ?? (ground.ceiling(x, y, z) < Infinity ? levelRule.inside : levelRule.outside);
  const look = looks[name];
  if (!look) throw new Error(`groundDirt.json has no look "${name}".`);
  return look;
}

/** All steps of wall feet, one list for each straight wall line. */
function wallFeet(levelRule: LevelRule, ground: DirtGround): Foot[][] {
  const lines = new Map<string, Foot[]>();
  const hanging = levelRule.hanging ?? [];
  for (const body of ground.bodies) {
    const { low, top, ring } = body;
    if (top - low < rule.wallMeters || (top - low < 3.5 && hanging.some(([x, z]) => covers(body, x, z, 0)))) continue;
    for (let side = 0; side < 4; side += 1) {
      const [ax, az] = ring[side]!;
      const [bx, bz] = ring[(side + 1) % 4]!;
      const length = Math.hypot(bx - ax, bz - az);
      if (length < 0.1) continue;
      const [cx, cz] = ring[(side + 2) % 4]!;
      const thick = Math.hypot(cx - bx, cz - bz);
      const along: Pair = [(bx - ax) / length, (bz - az) / length];
      const out: Pair = [along[1], -along[0]];
      const steps = Math.max(1, Math.round(length / rule.sampleMeters));
      const name = `${Math.round(Math.atan2(along[1], along[0]) * 200)} ${Math.round((ax * out[0] + az * out[1]) * 100)}`;
      for (let i = 0; i < steps; i += 1) {
        const d = ((i + 0.5) * length) / steps;
        const [wx, wz] = [ax + along[0] * d, az + along[1] * d];
        const at = (away: number, aside = 0): Pair => [wx + out[0] * away + along[0] * aside, wz + out[1] * away + along[1] * aside];
        const [fx, fz] = at(rule.foot);
        for (const y of ground.floors(fx, fz)) {
          if (y < low - 0.05 || y > top - rule.wallMeters || !ground.near(fx, y, fz)) continue;
          // A low step in a doorway is a threshold, also when the ceiling behind it is as low as the lintel.
          if (top - y < 0.35 && ground.ceiling(fx, y, fz) - y < doorway.lintel[1]!) continue;
          if (ground.wet(fx, y, fz) || !rule.deep.every((away) => ground.floor(at(away)[0], y, at(away)[1]))) continue;
          const look = lookAt(levelRule, ground, fx, y, fz);
          if (!look || look.amount <= 0 || [rule.foot, ...rule.deep].some((away) => ground.atDoor(at(away)[0], y, at(away)[1]))) continue;
          const corners = [-1, 1].map((way) => [0.15, 0.3, rule.cornerMeters].some((far) => ground.blocked(at(0.12, way * far)[0], y, at(0.12, way * far)[1]))) as [boolean, boolean];
          const level01 = noise(fx, y, fz) + (corners[0] || corners[1] ? rule.corner : 0) - (1 - look.amount);
          const dirt = level01 <= 0 ? 0 : Math.min(1, 0.35 + level01);
          const object = low > y - 0.05 && (top - y < 2.2 || Math.max(length, thick) < 2.5);
          const key = `${name} ${Math.round(y * 50)}`;
          const foot: Foot = { x: wx, y, z: wz, s: wx * along[0] + wz * along[1], half: length / steps / 2, along, out, look, dirt, corners, object, under: object ? Math.min(rule.under, thick * 0.45) : 0 };
          const line = lines.get(key);
          if (line) line.push(foot);
          else lines.set(key, [foot]);
        }
      }
    }
  }
  return [...lines.values()].map((line) => line.sort((a, b) => a.s - b.s));
}

function stripsOf(line: readonly Foot[], ground: DirtGround): DirtStrip[] {
  const strips: DirtStrip[] = [];
  const add = (feet: readonly Foot[]): void => {
    const first = feet[0]!;
    const last = feet.at(-1)!;
    const whole = last.s + last.half - first.s + first.half;
    if (whole < rule.shortest) return;
    // Long runs are more than one strip. The strips overlap where they fade.
    const count = Math.ceil(whole / rule.longest);
    const overlap = count > 1 ? 0.35 : 0;
    const length = (whole + overlap * (count - 1)) / count;
    const { along, out, y, look } = first;
    const put = (from: number, length: number, ends: Pair): void => {
      const [x, z] = [first.x + along[0] * from, first.z + along[1] * from];
      const random = (purpose: number) => chance(x, y, z, purpose + Math.round(out[0] * 2) * 7 + Math.round(out[1] * 2) * 13);
      const own = feet.filter(({ s }) => s - first.s >= from && s - first.s <= from + length);
      const dirt = own.reduce((sum, foot) => sum + foot.dirt, 0) / Math.max(1, own.length);
      // Dense enough for the thinnest post.
      const checks = Math.ceil(length / 0.15);
      const shares = Array.from({ length: checks + 1 }, (_, k) => 0.02 + (0.96 * k) / checks);
      const free = (deep: number) =>
        shares.every((share) => [deep, 0.01, deep / 2].every((away) =>
          ground.floor(x + along[0] * length * share + out[0] * away, y, z + along[1] * length * share + out[1] * away)));
      const wide = look.trim + between(look.depth, 0.5 * dirt + 0.5 * random(1));
      const depth = [wide, wide * 0.65].find(free);
      if (depth === undefined) {
        // Something stands in the way. Each half tries again.
        const half = length / 2 + 0.05;
        if (half < rule.shortest) return;
        put(from, half, [ends[0], 0]);
        put(from + length - half, half, [0, ends[1]]);
        return;
      }
      // The part of the picture. A strip that ends in a corner does not use the thin ends of the picture.
      const share = Math.min(0.9, length / rule.stripMeters);
      const start = 0.05 + random(2) * (0.9 - share);
      strips.push({
        x, y, z, along, out, length, depth, trim: Math.min(look.trim, depth * 0.5), under: Math.min(...feet.map((foot) => foot.under)),
        edge: Array.from({ length: Math.max(2, Math.min(4, Math.round(length / rule.edgeMeters))) + 1 }, (_, k) => 0.35 + 0.65 * random(40 + k)),
        row: Number(pick(look.strips, random(4))),
        u: random(3) < 0.5 ? [start, start + share] : [start + share, start],
        alpha: look.alpha * (0.6 + 0.4 * dirt),
        ends,
        tint: look.tint,
        light: look.light,
      });
    };
    // An end goes on without a fade only when the next wall covers its whole width.
    const meets = (foot: Foot, way: number) => {
      const d = way * (foot.half + 0.07);
      return [0.05, look.trim + look.depth[0] * 0.6, look.trim + look.depth[1]].every((away) =>
        ground.blocked(foot.x + along[0] * d + out[0] * away, y, foot.z + along[1] * d + out[1] * away));
    };
    for (let i = 0; i < count; i += 1) {
      put(i * (length - overlap) - first.half, length, [i === 0 && meets(first, -1) ? 1 : 0, i === count - 1 && meets(last, 1) ? 1 : 0]);
    }
  };
  let run: Foot[] = [];
  for (const foot of line) {
    const last = run.at(-1);
    if (last && (foot.dirt === 0 || foot.look !== last.look || foot.s - foot.half - (last.s + last.half) > 0.06)) {
      add(run);
      run = [];
    }
    // Two boxes can share a wall line. The second one adds nothing.
    if (foot.dirt > 0 && !(last && run.length > 0 && foot.s - last.s < 0.02)) run.push(foot);
  }
  if (run.length > 0) add(run);
  return strips;
}

function piecesOf(foot: Foot, ground: DirtGround, clear: readonly (readonly number[])[]): DirtPiece[] {
  const { x, y, z, along, out, look, dirt } = foot;
  const pieces: DirtPiece[] = [];
  const random = (purpose: number) => chance(x + out[0] * 0.3, y, z + out[1] * 0.3, purpose);
  const wanted = look.perMeter * foot.half * 2 * dirt * 1.6 * (foot.corners[0] || foot.corners[1] ? rule.cornerPieces : 1) * (foot.object ? rule.objectPieces : 1);
  const count = Math.floor(wanted) + (random(20) < wanted % 1 ? 1 : 0);
  for (let i = 0; i < count; i += 1) {
    const roll = (purpose: number) => random(30 + i * 12 + purpose);
    const name = pick(look.pieces, roll(0));
    const kind = name === undefined ? undefined : kinds[name];
    if (!name || !kind) continue;
    // More small pieces than large ones, and most of them close to the wall.
    const size = between(kind.size, roll(1) ** 1.4);
    const reach = size * HALF;
    const away = look.trim + reach + 0.01 + look.spread * roll(2) ** 1.7 * 2;
    const aside = (roll(3) - 0.5) * 0.4;
    const [px, pz] = [x + out[0] * away + along[0] * aside, z + out[1] * away + along[1] * aside];
    const free = [[0, 0], [reach, 0], [-reach, 0], [0, reach], [0, -reach], [reach * 0.7, reach * 0.7], [-reach * 0.7, reach * 0.7], [reach * 0.7, -reach * 0.7], [-reach * 0.7, -reach * 0.7]]
      .every(([dx, dz]) => ground.floor(px + dx!, y, pz + dz!));
    if (!free || ground.atDoor(px, y, pz) || clear.some(([cx, cy, cz]) => Math.abs(cy! - y) < 1.5 && Math.hypot(cx! - px, cz! - pz) < data.keepClear)) continue;
    pieces.push({
      kind: name, shape: kind.shape, cell: kind.cells[Math.floor(roll(4) * kind.cells.length)]!,
      x: px, y, z: pz, yaw: roll(5) * Math.PI * 2, size, high: between(kind.high, roll(6)), tint: look.tint, light: Math.sqrt(look.light), seed: roll(7),
    });
  }
  return pieces;
}

/** Makes the plan of a level. The same level gives the same plan. `keepClear`: more places without loose pieces. */
export function planGroundDirt(level: Level, keepClear: readonly Vec3[] = []): DirtPlan {
  const levelRule = levels[level.id] ?? (data.default as LevelRule);
  const zones = levelRule.zones ?? [];
  if (levelRule.onlyZones && zones.length === 0) return { strips: [], pieces: [] };
  const area = levelRule.onlyZones
    ? [Math.min(...zones.map((zone) => zone.area[0])) - 2, Math.min(...zones.map((zone) => zone.area[1])) - 2, Math.max(...zones.map((zone) => zone.area[2])) + 2, Math.max(...zones.map((zone) => zone.area[3])) + 2]
    : undefined;
  const ground = new DirtGround(level, area);
  // Zones without the rest of the level are places that players reach. The way to them can lie outside of the zones.
  if (!levelRule.onlyZones) ground.walk();
  const clear = [...(level.weaponSpots ?? []), ...(level.luckyCrates ?? []), ...(level.restores ?? [])].map(({ position }) => position);
  clear.push(...keepClear);
  const lines = wallFeet(levelRule, ground);
  let strips = lines.flatMap((line) => stripsOf(line, ground));
  let pieces = lines.flatMap((line) => line.flatMap((foot) => (foot.dirt > 0 ? piecesOf(foot, ground, clear) : [])));
  // Over the budget, a seeded share goes away in all places. No room loses all of its dirt.
  if (strips.length > budget.strips) {
    const keep = budget.strips / strips.length;
    strips = strips.filter(({ x, y, z }) => chance(x, y, z, 70) < keep).slice(0, budget.strips);
  }
  const cost = pieces.reduce((sum, { shape }) => sum + DIRT_TRIANGLES[shape], 0);
  let left = budget.triangles - strips.reduce((sum, strip) => sum + stripTriangles(strip), 0);
  const keep = Math.min(budget.pieces / pieces.length, left / cost);
  if (keep < 1) pieces = pieces.filter(({ x, y, z, shape }) => chance(x, y, z, 71) < keep && (left -= DIRT_TRIANGLES[shape]) >= 0).slice(0, budget.pieces);
  return { strips, pieces };
}
