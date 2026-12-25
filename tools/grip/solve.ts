// Grip solver: finds the first-person right-hand hold of a weapon by search, not by eye.
//
// Method (as in VR hand interaction and in grasp synthesis):
// 1. Try many placements of the weapon in the hand at once: shift (x, y, z) and pitch, as `gripShift` and
//    `gripPitchDegrees` in look.json. A placement whose palm cuts into the weapon is rejected.
// 2. For each placement, each finger closes from open, all three joints together. When a segment touches the weapon,
//    it and the joints before it stop, and the joints after it close on. Joint limits: `LIMITS` in hand.ts.
// 3. The index goes onto the trigger: a search over its joint bends for the smallest distance from the pad to the
//    trigger point, without a cut.
// 4. A score adds palm cut, hovering fingers, finger cuts, the trigger distance and the distance of the hand web to
//    the top of the back strap. The best placements come out as look.json values.
// 5. Each placement also poses the first-person arms of the game (arm.ts, the same IK as in the browser). A wrist
//    bent past its limits, an arm that cannot reach and a sleeve in the view cost much.
// 6. The best candidates go through the contact measure of the game (FirstPersonArms.contact, as the debug flag
//    fpCheck): each cut deeper than 1 mm costs much. The fast distance grid cannot see the skin near the wrist,
//    which moves with the forearm.
//
// Run: node tools/grip/solve.ts <weapon> [--top 5] [--write]
//   Prints the best candidates. Writes review/grip/out/<weapon>-r.json (all top candidates).
//   --write puts the best one into look.json, firstPerson.stances.<weapon>.
// Check in the game: node tools/look.ts --weapon <weapon>.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { Box3, Matrix4, Mesh, Quaternion, Triangle, Vector3 } from "three";
import { weaponToSocket } from "../../packages/client/src/view/weaponSocket.ts";
import { DistanceGrid } from "./sdf.ts";
import { FINGERS, Hands, LIMITS } from "./hand.ts";
import type { Finger, Side } from "./hand.ts";
import { loadGlb } from "./glb.ts";
import look from "@game/data/view/look.json" with { type: "json" };
import { ArmCheck, viewCost } from "./arm.ts";
import type { ArmResult } from "./arm.ts";
import type { StanceData } from "../../packages/client/src/view/stance.ts";
import { gameFolder, projectFolder } from "../build/gameFolder.ts";
import { DEFAULT_CHARACTER, getCharacter } from "@kit/sim";

const CONTACT = 0.0005;
const PALM = ["hand_r", "thumb_01_r"];
const STEP = 2;
/** The thumb keeps this much room to the other fingers (vertex to vertex, meters): the skin of both lies between. */
const SKIN = 0.002;

interface Target {
  trigger: [number, number, number];
  web: [number, number, number];
  box: [[number, number, number], [number, number, number]];
}

export interface Turn {
  bone: string;
  axis: number[];
  degrees: number;
}

export interface Candidate {
  gripShift: number[];
  gripPitchDegrees: number;
  triggerFinger: Turn[];
  fingers: Turn[];
  score: number;
  /** Millimeters. */
  metrics: Record<string, number>;
}

/** The world transform of the weapon for a hold: the socket frame times the inverse of `weaponToSocket`. */
function weaponWorld(socket: Matrix4, shift: number[], pitch: number): Matrix4 {
  return socket.clone().multiply(weaponToSocket(shift, pitch).invert());
}

export class Solver {
  private toWeapon = new Matrix4();
  private readonly point = new Vector3();

  readonly hands: Hands;
  readonly grid: DistanceGrid;
  readonly target: Target;
  readonly side: Side;

  constructor(hands: Hands, grid: DistanceGrid, target: Target, side: Side) {
    this.hands = hands;
    this.grid = grid;
    this.target = target;
    this.side = side;
  }

  hold(shift: number[], pitch: number): void {
    this.avoid = [];
    this.hands.reset(this.side);
    this.toWeapon = weaponWorld(this.hands.frame("weapon"), shift, pitch).invert();
  }

  /** The world transform of the weapon for the last hold. */
  weaponFrame(): Matrix4 {
    return this.toWeapon.clone().invert();
  }

  toWeaponMatrix(): Matrix4 {
    return this.toWeapon;
  }

  /**
   * The smallest signed distance of the vertices of some bones to the weapon, in meters. After `avoidFingers`, the
   * outer thumb segments also count their room to the other fingers (less `SKIN`).
   */
  gap(bones: readonly string[]): number {
    let least = Infinity;
    for (const bone of bones) {
      for (const v of this.hands.vertices(bone)) {
        least = Math.min(least, this.grid.at(this.hands.vertex(v, this.point).applyMatrix4(this.toWeapon)));
      }
    }
    if (this.avoid.length) {
      const outer = bones.filter((bone) => bone === `thumb_02_${this.side}` || bone === `thumb_03_${this.side}`);
      if (outer.length) least = Math.min(least, this.fingerRoom(outer) - SKIN);
    }
    return least;
  }

  /** The vertices of the other fingers in their current pose, for the thumb (see `gap`). */
  private avoid: Vector3[] = [];

  /**
   * Keeps the thumb off the other fingers from now on. The thumb root sits beside the index root on every hand, so
   * only the outer segments count: thumb 02 and 03 against finger 02 and 03.
   */
  avoidFingers(): void {
    this.avoid = [];
    for (const finger of ["index", "middle", "ring", "pinky"]) for (const j of [2, 3]) {
      for (const v of this.hands.vertices(`${finger}_0${j}_${this.side}`)) this.avoid.push(this.hands.vertex(v, new Vector3()));
    }
  }

  /** The smallest distance from the vertices of some bones to the other fingers (`avoidFingers`), in meters. */
  fingerRoom(bones: readonly string[]): number {
    let least = Infinity;
    for (const bone of bones) {
      for (const v of this.hands.vertices(bone)) {
        this.hands.vertex(v, this.point);
        for (const other of this.avoid) least = Math.min(least, this.point.distanceToSquared(other));
      }
    }
    return Math.sqrt(least);
  }

  inWeapon(world: Vector3): Vector3 {
    return world.clone().applyMatrix4(this.toWeapon);
  }

  /**
   * Closes a finger from open until its segments touch the weapon or reach their limits. All joints close together.
   * A touching segment stops with the joints before it. Gives the smallest gap of the finger at the end.
   */
  curl(finger: Finger, spread = 0, root?: number): { gap: number; touching: boolean } {
    const joints = [1, 2, 3].map((j) => `${finger}_0${j}_${this.side}`);
    const limits = LIMITS[finger];
    const bends = limits.map(([low]) => Math.max(low, 0));
    // A fixed root bend (see `wrap`): only the outer joints close.
    if (root !== undefined) bends[0] = root;
    const set = () => joints.forEach((joint, i) => this.hands.setBend(joint, bends[i]!, i === 0 ? spread : 0));
    set();
    const start = this.gap(joints);
    if (start < CONTACT) return { gap: start, touching: true };
    let active = root !== undefined ? 1 : 0;
    for (let guard = 0; guard < 200 && active < 3; guard += 1) {
      const before = [...bends];
      let moved = false;
      for (let i = active; i < 3; i += 1) {
        const next = Math.min(limits[i]![1], bends[i]! + STEP);
        if (next > bends[i]!) moved = true;
        bends[i] = next;
      }
      if (!moved) break;
      set();
      // The first segment from the hand that touches.
      let hit = -1;
      for (let s = active; s < 3; s += 1) if (this.gap(joints.slice(s, s + 1)) < CONTACT) { hit = s; break; }
      if (hit < 0) continue;
      // Undo this step, then stop the joints up to the touching segment.
      bends.splice(0, 3, ...before);
      set();
      active = hit + 1;
    }
    const gap = this.gap(joints);
    return { gap, touching: gap < 0.002 };
  }

  /**
   * A finger also turns sideways at its root (`spread`, degrees): up to 40 for the thumb, 15 for the others. Keeps the
   * smallest spread with no cut and a touch, else the largest gap.
   */
  curlSpread(finger: Finger): { gap: number; touching: boolean } {
    let best = { gap: -Infinity, touching: false, spread: 0 };
    const rank = (r: { gap: number; touching: boolean }) => (r.gap >= -CONTACT ? (r.touching ? 2 : 1) : 0);
    const [limit, step] = finger === "thumb" ? [40, 10] : [15, 5];
    for (let spread = -limit; spread <= limit; spread += step) {
      const result = this.curl(finger, spread);
      if (rank(result) > rank(best) || (rank(result) === rank(best) && (rank(result) === 0 ? result.gap > best.gap : Math.abs(spread) < Math.abs(best.spread)))) {
        best = { ...result, spread };
      }
    }
    return this.curl(finger, best.spread);
  }

  /**
   * Wraps a finger closer around the grip after `curlSpread`: the root joint closes further, then the outer joints
   * close until they touch. Keeps the pose with the smallest largest segment gap and no cut. A plain curl closes all
   * joints together, so the tip touches first and the middle segment stands off the grip.
   */
  wrap(finger: Finger): { gap: number; worst: number } {
    const joints = [1, 2, 3].map((j) => `${finger}_0${j}_${this.side}`);
    const spread = this.hands.spread(joints[0]!);
    const worstGap = () => Math.max(...joints.map((joint) => this.gap([joint])));
    const start = this.hands.bend(joints[0]!);
    let best = { root: start, bends: joints.map((joint) => this.hands.bend(joint)), worst: worstGap() };
    for (let root = start + 5; root <= LIMITS[finger][0][1]; root += 5) {
      const result = this.curl(finger, spread, root);
      if (result.gap < -CONTACT) break;
      const worst = worstGap();
      if (worst < best.worst) best = { root, bends: joints.map((joint) => this.hands.bend(joint)), worst };
    }
    joints.forEach((joint, i) => this.hands.setBend(joint, best.bends[i]!, i === 0 ? spread : 0));
    return { gap: this.gap(joints), worst: best.worst };
  }

  /** The index pad: the middle of the last segment. */
  pad(): Vector3 {
    return this.hands.head(`index_03_${this.side}`).lerp(this.hands.head(`index_04_leaf_${this.side}`), 0.5);
  }

  /** The index bends with the pad nearest to the trigger and no cut. Gives the distance in meters. */
  trigger(): number {
    const joints = [1, 2, 3].map((j) => `index_0${j}_${this.side}`);
    const trigger = new Vector3(...this.target.trigger);
    let best = { distance: Infinity, bends: [0, 0, 0], spread: 0 };
    for (let spread = -20; spread <= 20; spread += 5) {
      for (let a = -10; a <= 80; a += 5) {
        for (let b = 0; b <= 100; b += 5) {
          const c = Math.min(75, b * 0.7);
          this.hands.setBend(joints[0]!, a, spread);
          this.hands.setBend(joints[1]!, b);
          this.hands.setBend(joints[2]!, c);
          if (this.gap(joints) < 0) continue;
          const distance = this.inWeapon(this.pad()).distanceTo(trigger);
          if (distance < best.distance) best = { distance, bends: [a, b, c], spread };
        }
      }
    }
    joints.forEach((joint, i) => this.hands.setBend(joint, best.bends[i]!, i === 0 ? best.spread : 0));
    return best.distance;
  }

  /** The turns that give the current finger pose from the clip pose, in the order the game applies them. */
  turns(): { triggerFinger: Turn[]; fingers: Turn[] } {
    const final = new Map<string, number>();
    const spreads = new Map<string, number>();
    for (const finger of FINGERS) for (const j of [1, 2, 3]) {
      const name = `${finger}_0${j}_${this.side}`;
      final.set(name, this.hands.bend(name));
      spreads.set(name, this.hands.spread(name));
    }
    this.hands.reset(this.side);
    const socketTurn = new Quaternion().setFromRotationMatrix(this.hands.frame("weapon")).invert();
    const out = { triggerFinger: [] as Turn[], fingers: [] as Turn[] };
    for (const finger of FINGERS) for (const j of [1, 2, 3]) {
      const name = `${finger}_0${j}_${this.side}`;
      const list = finger === "index" && this.side === "r" ? out.triggerFinger : out.fingers;
      const round = (axis: Vector3) => axis.toArray().map((v) => Math.round(v * 1e4) / 1e4);
      // Spread first, then bend: the same order as setBend (clip · spread · bend).
      const spread = spreads.get(name)!;
      if (Math.abs(spread) >= 0.5) {
        list.push({ bone: name, axis: round(this.hands.spreadAxis(name).applyQuaternion(socketTurn)), degrees: Math.round(spread * 10) / 10 });
        this.hands.setBend(name, this.hands.bend(name), spread);
      }
      const degrees = final.get(name)! - this.hands.bend(name);
      const axis = this.hands.bendAxis(name).applyQuaternion(socketTurn);
      this.hands.setBend(name, final.get(name)!, spread);
      if (Math.abs(degrees) < 0.5) continue;
      list.push({ bone: name, axis: round(axis), degrees: Math.round(degrees * 10) / 10 });
    }
    return out;
  }
}

export async function weaponTriangles(weapon: string): Promise<Triangle[]> {
  const gltf = await loadGlb(`${gameFolder}/assets/models/weapons/${weapon}.glb`);
  gltf.scene.updateMatrixWorld(true);
  const triangles: Triangle[] = [];
  gltf.scene.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const position = object.geometry.getAttribute("position");
    const index = object.geometry.getIndex();
    const count = index ? index.count : position.count;
    const corner = (i: number) => new Vector3().fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(object.matrixWorld);
    for (let i = 0; i + 2 < count; i += 3) triangles.push(new Triangle(corner(i), corner(i + 1), corner(i + 2)));
  });
  return triangles;
}

/** The distance grid of a weapon in the box of one hand, with the `solids` of weapons.json. */
export async function weaponGrid(weapon: string, [min, max]: readonly (readonly number[])[]): Promise<DistanceGrid> {
  const box = (from: readonly number[], to: readonly number[]) => new Box3(new Vector3(...(from as [number, number, number])), new Vector3(...(to as [number, number, number])));
  const solids = (JSON.parse(readFileSync(`${gameFolder}/tools/grip/weapons.json`, "utf8"))[weapon]?.solids ?? []) as [number[], number[]][];
  return new DistanceGrid(await weaponTriangles(weapon), box(min!, max!), undefined, undefined, solids.map(([from, to]) => box(from, to)));
}

/**
 * The cost of the arm pose of a hold: degrees past the wrist limits (the game tests allow less than 1), a hand that
 * the arm cannot bring to its grip (more than 2 cm), and upper-arm vertices in the view.
 */
function armCost(arm: ArmResult, side: Side): number {
  const wrist = side === "r" ? arm.rightWrist : arm.leftWrist;
  const reach = side === "r" ? arm.rightReach : arm.leftReach;
  return Math.max(0, wrist - 0.5) * 20 + Math.max(0, reach - 0.02) * 2000 + viewCost(arm);
}

/** The cost of the cuts of one hand as the game measures them: each millimeter past 1 mm. */
function cutCost(cuts: Record<string, number>): number {
  return Object.values(cuts).reduce((sum, cut) => sum + Math.max(0, cut - 1) * 20, 0);
}

/** How many candidates go through the contact measure of the game. */
const FINALISTS = 80;

/** An arm model for the left-hand search: first person (`ArmCheck`) or third person (thirdPerson.ts). */
export interface ArmModel {
  check(values: StanceData): ArmResult;
  cuts(values: StanceData, side: Side): Record<string, number>;
}

/**
 * Solver settings: `body` (stance values over look.json for the arm check), `arm: false` (no arm cost), `armModel`
 * (left hand only: another arm model than first person), `handScale` (default first person) and `pitches` (right
 * hand only: the grip pitches to try, default 0 to 45).
 */
export interface SolveOptions {
  body?: StanceData;
  arm?: boolean;
  armModel?: ArmModel;
  handScale?: number;
  pitches?: readonly number[];
}

const range = (low: number, high: number, step: number) =>
  Array.from({ length: Math.round((high - low) / step) + 1 }, (_, i) => Math.round((low + i * step) * 1e4) / 1e4);

/** Score weights. `webFree`: web distance in meters without a cost. */
export const WEIGHTS = { web: 0.3, webFree: 0.02, trigger: 1.5 };

export async function solveRight(weapon: string, top = 5, log = console.log, options: SolveOptions = {}): Promise<Candidate[]> {
  const targets = JSON.parse(readFileSync(`${gameFolder}/tools/grip/weapons.json`, "utf8"))[weapon]?.right as Target | undefined;
  if (!targets) throw new Error(`game/tools/grip/weapons.json has no right-hand targets for "${weapon}".`);
  const hands = await Hands.load(`${gameFolder}/assets/models/${getCharacter(DEFAULT_CHARACTER).model}.glb`, options.handScale);
  const grid = await weaponGrid(weapon, targets.box);
  const solver = new Solver(hands, grid, targets, "r");
  const arm = await ArmCheck.load(weapon);
  arm.body = options.body ?? {};
  const armWeight = options.arm === false ? 0 : 1;
  const web = new Vector3(...targets.web);
  const ranked: { shift: number[]; pitch: number; rough: number }[] = [];
  // Stage 1: palm and web only, for each placement.
  for (const pitch of options.pitches ?? range(0, 45, 5)) for (const x of range(-0.02, 0.04, 0.01)) for (const y of range(-0.09, 0.03, 0.01)) for (const z of range(-0.07, 0.01, 0.01)) {
    solver.hold([x, y, z], pitch);
    // The ball of the thumb (thumb_01) belongs to the palm: no finger move can take it out of the weapon.
    const palm = solver.gap(PALM);
    if (palm < -0.003) continue;
    const webPoint = solver.inWeapon(hands.head("index_01_r").lerp(hands.head("thumb_02_r"), 0.5));
    // The index root must be within reach of the trigger: about 0.8 of the index length (8.5 cm at hand scale 0.85).
    const triggerReach = (0.068 * (options.handScale ?? look.firstPerson.handScale)) / look.firstPerson.handScale;
    const reach = solver.inWeapon(hands.head("index_01_r")).distanceTo(new Vector3(...targets.trigger));
    const rough =
      Math.max(0, -palm - 0.001) * 10000 + Math.max(0, palm - 0.003) * 1000 + Math.max(0, webPoint.distanceTo(web) - WEIGHTS.webFree) * 1000 * WEIGHTS.web + Math.max(0, reach - triggerReach) * 1500 +
      (armWeight ? armCost(arm.check({ gripShift: [x, y, z], gripPitchDegrees: pitch }), "r") : 0);
    ranked.push({ shift: [x, y, z], pitch, rough });
  }
  ranked.sort((a, b) => a.rough - b.rough);
  log(`${ranked.length} placements without a palm cut. Fingers for the best 80.`);
  // Stage 2: fingers and trigger for the best placements.
  const results: Candidate[] = [];
  for (const { shift, pitch } of ranked.slice(0, 80)) {
    solver.hold(shift, pitch);
    const metrics: Record<string, number> = {};
    let score = 0;
    const palm = solver.gap(PALM);
    metrics.palmGap = palm * 1000;
    score += Math.max(0, -palm - 0.001) * 10000 + Math.max(0, palm - 0.003) * 1000;
    let trigger = 0;
    // The thumb closes last: it stops at the other fingers, so they must have their final pose.
    for (const finger of ["middle", "ring", "pinky", "index", "thumb"] as const) {
      if (finger === "index") {
        trigger = solver.trigger();
        solver.avoidFingers();
        continue;
      }
      const { gap, touching } = solver.curlSpread(finger);
      metrics[`${finger}Gap`] = gap * 1000;
      score += gap < 0 ? -gap * 5000 : touching ? 0 : 2 + gap * 1000;
    }
    metrics.thumbRoom = solver.fingerRoom(["thumb_02_r", "thumb_03_r"]) * 1000;
    metrics.trigger = trigger * 1000;
    score += trigger * 1000 * WEIGHTS.trigger;
    const webPoint = solver.inWeapon(hands.head("index_01_r").lerp(hands.head("thumb_02_r"), 0.5));
    metrics.web = webPoint.distanceTo(web) * 1000;
    score += Math.max(0, metrics.web - WEIGHTS.webFree * 1000) * WEIGHTS.web;
    score += Math.max(0, pitch - 25) * 0.2;
    const pose = arm.check({ gripShift: shift, gripPitchDegrees: pitch });
    metrics.wrist = pose.rightWrist;
    score += armCost(pose, "r") * armWeight;
    results.push({ gripShift: shift, gripPitchDegrees: pitch, ...solver.turns(), score, metrics });
  }
  results.sort((a, b) => a.score - b.score);
  const finalists = results.slice(0, FINALISTS);
  // The contact measure of the game is the first-person hand: skip it for another hand scale (third person).
  const firstPerson = (options.handScale ?? look.firstPerson.handScale) === look.firstPerson.handScale;
  for (const item of firstPerson ? finalists : []) {
    const cuts = arm.cuts({ gripShift: item.gripShift, gripPitchDegrees: item.gripPitchDegrees, triggerFinger: item.triggerFinger, fingers: item.fingers }, "r");
    item.metrics.gameCut = Math.max(0, ...Object.values(cuts));
    item.score += cutCost(cuts);
  }
  finalists.sort((a, b) => a.score - b.score);
  return finalists.slice(0, top);
}

/**
 * The right-hand fingers for one fixed grip (shift and pitch), for example the third-person hand at scale 1: each
 * finger closes until it touches, the index goes onto the trigger. Gives the turns and the gaps in millimeters.
 */
export async function rightFingers(
  weapon: string,
  shift: readonly number[],
  pitch: number,
  handScale: number,
  wrapFingers: readonly Finger[] = [],
): Promise<{ triggerFinger: Turn[]; fingers: Turn[]; metrics: Record<string, number> }> {
  const targets = JSON.parse(readFileSync(`${gameFolder}/tools/grip/weapons.json`, "utf8"))[weapon]?.right as Target | undefined;
  if (!targets) throw new Error(`game/tools/grip/weapons.json has no right-hand targets for "${weapon}".`);
  const hands = await Hands.load(`${gameFolder}/assets/models/${getCharacter(DEFAULT_CHARACTER).model}.glb`, handScale);
  const grid = await weaponGrid(weapon, targets.box);
  const solver = new Solver(hands, grid, targets, "r");
  solver.hold([...shift], pitch);
  const metrics: Record<string, number> = { palmGap: solver.gap(PALM) * 1000 };
  for (const finger of ["middle", "ring", "pinky"] as const) {
    metrics[`${finger}Gap`] = solver.curlSpread(finger).gap * 1000;
    if (!wrapFingers.includes(finger)) continue;
    const wrapped = solver.wrap(finger);
    metrics[`${finger}Gap`] = wrapped.gap * 1000;
    metrics[`${finger}Worst`] = wrapped.worst * 1000;
  }
  metrics.trigger = solver.trigger() * 1000;
  // The thumb closes last and stops at the other fingers.
  solver.avoidFingers();
  metrics.thumbGap = solver.curlSpread("thumb").gap * 1000;
  metrics.thumbRoom = solver.fingerRoom([`thumb_02_r`, `thumb_03_r`]) * 1000;
  return { ...solver.turns(), metrics };
}

export interface LeftCandidate {
  leftHand: { position: number[]; rotation: number[] };
  fingers: Turn[];
  score: number;
  metrics: Record<string, number>;
}

interface LeftTarget {
  barrel: [[number, number, number], [number, number, number]];
  fingers: [number, number, number];
  box: [[number, number, number], [number, number, number]];
  /** More bones that must not cut the weapon with open fingers, for a wide fore-end (for example "pinky_01_l"). */
  palm?: string[];
  /** The rolls around the barrel that the search tries, in degrees: [from, to, step]. Without it: [-30, 40, 10]. */
  rolls?: [number, number, number];
}

/**
 * The left hand on the front of the weapon, for a right-hand hold (`shift`, `pitch`). Starts from `start` (the
 * look.json `leftHand`: wrist point in socket axes relative to the weapon origin, turn relative to the socket) and
 * tries rolls around the barrel, turns, tilts and moves. Then the fingers and the thumb close as for the right hand.
 */
export async function solveLeft(
  weapon: string,
  shift: number[],
  pitch: number,
  start: { position: number[]; rotation: number[] },
  top = 5,
  log = console.log,
  options: SolveOptions = {},
): Promise<LeftCandidate[]> {
  const target = JSON.parse(readFileSync(`${gameFolder}/tools/grip/weapons.json`, "utf8"))[weapon]?.left as LeftTarget | undefined;
  if (!target) throw new Error(`game/tools/grip/weapons.json has no left-hand targets for "${weapon}".`);
  const hands = await Hands.load(`${gameFolder}/assets/models/${getCharacter(DEFAULT_CHARACTER).model}.glb`, options.handScale);
  const grid = await weaponGrid(weapon, target.box);
  const solver = new Solver(hands, grid, { trigger: [0, 0, 0], web: [0, 0, 0], box: target.box }, "l");
  let arm: ArmModel;
  if (options.armModel) arm = options.armModel;
  else {
    const first = await ArmCheck.load(weapon);
    first.body = options.body ?? {};
    arm = first;
  }
  solver.hold(shift, pitch);
  const weaponFrame = solver.weaponFrame();
  const modelToSocket = new Quaternion().setFromRotationMatrix(weaponToSocket(shift, pitch));
  const [sx, sy, sz] = start.position as [number, number, number];
  const startTurn = modelToSocket.clone().multiply(new Quaternion(...(start.rotation as [number, number, number, number])).normalize());
  const startPoint = new Vector3(sx, sz, -sy);
  const axisPoint = new Vector3(...target.barrel[0]);
  const axis = new Vector3(...target.barrel[1]).normalize();
  const wanted = new Vector3(...target.fingers).normalize();
  const palmBones = ["hand_l", "thumb_01_l"];
  /** Bones that must stay out of the weapon with open fingers. They do not count as palm contact. */
  const clearBones = target.palm ?? [];
  const place = (roll: number, yaw: number, tilt: number, move: Vector3) => {
    const rollTurn = new Quaternion().setFromAxisAngle(axis, (roll * Math.PI) / 180);
    const turn = new Quaternion()
      .setFromAxisAngle(new Vector3(0, 1, 0), (yaw * Math.PI) / 180)
      .multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), (tilt * Math.PI) / 180))
      .multiply(rollTurn)
      .multiply(startTurn);
    const point = startPoint.clone().sub(axisPoint).applyQuaternion(rollTurn).add(axisPoint).add(move);
    hands.reset("l");
    hands.placeHand("l", weaponFrame.clone().multiply(new Matrix4().compose(point, turn, new Vector3(1, 1, 1))));
    return { point, turn };
  };
  /** The look.json `leftHand` of a placement. */
  const leftHand = (point: Vector3, turn: Quaternion) => {
    const socketTurn = modelToSocket.clone().invert().multiply(turn);
    const round = (values: number[]) => values.map((v) => Math.round(v * 1e4) / 1e4);
    return { position: round([point.x, -point.z, point.y]), rotation: round([socketTurn.x, socketTurn.y, socketTurn.z, socketTurn.w]) };
  };
  const armPose = (point: Vector3, turn: Quaternion) => arm.check({ gripShift: shift, gripPitchDegrees: pitch, leftHand: leftHand(point, turn) });
  const palmCentre = () => {
    const sum = new Vector3();
    const list = hands.vertices("hand_l");
    for (const v of list) sum.add(solver.inWeapon(hands.vertex(v, new Vector3())));
    return sum.divideScalar(list.length);
  };
  const fingerAngle = () => {
    const direction = new Vector3(0, 1, 0).transformDirection(hands.bone("hand_l").matrixWorld).transformDirection(solver.toWeaponMatrix());
    return (direction.angleTo(wanted) * 180) / Math.PI;
  };
  const rough = (point: Vector3, turn: Quaternion) => {
    const palm = solver.gap(palmBones);
    if (palm < -0.003) return Infinity;
    if (clearBones.length > 0 && solver.gap(clearBones) < -0.002) return Infinity;
    return (
      armCost(armPose(point, turn), "l") +
      Math.max(0, -palm - 0.001) * 10000 +
      Math.max(0, palm - 0.003) * 1000 +
      Math.max(0, Math.abs(palmCentre().x - axisPoint.x) - 0.005) * 1000 +
      Math.max(0, fingerAngle() - 20) * 0.2
    );
  };
  const tries: { roll: number; yaw: number; tilt: number; move: Vector3; rough: number }[] = [];
  for (const roll of range(...(target.rolls ?? ([-30, 40, 10] as const)))) for (const yaw of range(-20, 20, 10)) for (const tilt of range(-15, 15, 15))
    for (const dx of range(-0.02, 0.02, 0.01)) for (const dy of range(-0.02, 0.02, 0.01)) for (const dz of range(-0.04, 0.04, 0.02)) {
      const move = new Vector3(dx, dy, dz);
      const { point, turn } = place(roll, yaw, tilt, move);
      const value = rough(point, turn);
      if (Number.isFinite(value)) tries.push({ roll, yaw, tilt, move, rough: value });
    }
  tries.sort((a, b) => a.rough - b.rough);
  log(`${tries.length} left-hand placements without a palm cut. Fingers for the best 80.`);
  const results: LeftCandidate[] = [];
  for (const item of tries.slice(0, 80)) {
    const { point, turn } = place(item.roll, item.yaw, item.tilt, item.move);
    const metrics: Record<string, number> = { roll: item.roll, yaw: item.yaw, tilt: item.tilt };
    const palm = solver.gap(palmBones);
    metrics.palmGap = palm * 1000;
    metrics.palmX = palmCentre().x * 1000;
    metrics.fingerAngle = fingerAngle();
    metrics.wrist = armPose(point, turn).leftWrist;
    let score = item.rough;
    for (const finger of ["index", "middle", "ring", "pinky", "thumb"] as const) {
      const { gap, touching } = solver.curlSpread(finger);
      metrics[`${finger}Gap`] = gap * 1000;
      score += gap < 0 ? -gap * 5000 : touching ? 0 : 2 + gap * 1000;
    }
    results.push({
      leftHand: leftHand(point, turn),
      fingers: solver.turns().fingers,
      score,
      metrics,
    });
  }
  results.sort((a, b) => a.score - b.score);
  const finalists = results.slice(0, FINALISTS);
  for (const item of finalists) {
    const cuts = arm.cuts({ gripShift: shift, gripPitchDegrees: pitch, leftHand: item.leftHand, fingers: item.fingers }, "l");
    item.metrics.gameCut = Math.max(0, ...Object.values(cuts));
    item.score += cutCost(cuts);
  }
  finalists.sort((a, b) => a.score - b.score);
  return finalists.slice(0, top);
}

const LOOK = `${gameFolder}/data/view/look.json`;

/** look.json with an empty stance for a weapon that has none yet. */
function lookText(weapon: string): string {
  const text = readFileSync(LOOK, "utf8");
  const { stances } = (JSON.parse(text) as { firstPerson: { stances: Record<string, unknown> } }).firstPerson;
  if (stances[weapon]) return text;
  const more = Object.keys(stances).length > 0;
  return text.replace(/"stances":\s*\{/, (head) => `${head}\n      "${weapon}": {}${more ? "," : "\n    "}`);
}

/** The stance of a weapon in look.json, and where its block is in the text. */
function stanceBlock(text: string, weapon: string): { start: number; end: number; stance: Record<string, unknown> } {
  const stances = text.indexOf('"stances"');
  const start = text.indexOf(`"${weapon}": {`, stances);
  if (stances < 0 || start < 0) throw new Error(`look.json has no stance for "${weapon}".`);
  const open = text.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === "{") depth += 1;
    if (text[i] === "}") depth -= 1;
    if (depth === 0) return { start: open, end: i + 1, stance: JSON.parse(text.slice(open, i + 1)) };
  }
  throw new Error("look.json: unclosed stance block.");
}

/** Writes a stance block in the style of look.json: one key on each line, one turn on each line. */
function formatStance(stance: Record<string, unknown>): string {
  const pad = "        ";
  const lines = Object.entries(stance).map(([key, value]) => {
    if (Array.isArray(value) && value.length > 0 && typeof value[0] === "object") {
      return `${pad}"${key}": [\n${value.map((item) => `${pad}  ${inline(item)}`).join(",\n")}\n${pad}]`;
    }
    return `${pad}"${key}": ${inline(value)}`;
  });
  return `{\n${lines.join(",\n")}\n      }`;
}

function inline(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(inline).join(", ")}]`;
  if (value && typeof value === "object") return `{ ${Object.entries(value).map(([k, v]) => `"${k}": ${inline(v)}`).join(", ")} }`;
  return JSON.stringify(value);
}

/** Puts a right-hand or left-hand candidate (and a body pose) into look.json. The turns of the other hand stay. */
export function writeStance(weapon: string, side: Side, candidate: Candidate | LeftCandidate, body: StanceData = {}): void {
  const text = lookText(weapon);
  const { start, end, stance } = stanceBlock(text, weapon);
  Object.assign(stance, body);
  const others = ((stance.fingers as Turn[] | undefined) ?? []).filter((turn) => !turn.bone.endsWith(`_${side}`));
  if (side === "r") {
    const right = candidate as Candidate;
    stance.gripShift = right.gripShift;
    stance.gripPitchDegrees = right.gripPitchDegrees;
    stance.triggerFinger = right.triggerFinger;
    stance.fingers = [...right.fingers, ...others];
  } else {
    const left = candidate as LeftCandidate;
    stance.leftHand = left.leftHand;
    stance.fingers = [...others, ...left.fingers];
  }
  const next = text.slice(0, start) + formatStance(stance) + text.slice(end);
  JSON.parse(next);
  writeFileSync(LOOK, next);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [weapon, ...flags] = process.argv.slice(2);
  if (!weapon) throw new Error("Usage: node tools/grip/solve.ts <weapon> [--hand r|l] [--top 5] [--web 0.3] [--write <n>]");
  const option = (name: string) => (flags.includes(name) ? flags[flags.indexOf(name) + 1] : undefined);
  const top = Number(option("--top")) || 5;
  const side = (option("--hand") ?? "r") as Side;
  if (option("--web")) WEIGHTS.web = Number(option("--web"));
  const started = Date.now();
  const stance = stanceBlock(lookText(weapon), weapon).stance as {
    gripShift?: number[];
    gripPitchDegrees?: number;
    leftHand?: { position: number[]; rotation: number[] };
  };
  const best =
    side === "r"
      ? await solveRight(weapon, top)
      : await solveLeft(weapon, stance.gripShift ?? [0, 0, 0], stance.gripPitchDegrees ?? 0, stance.leftHand ?? { position: [0, 0.25, 0], rotation: [0, 0, 0, 1] }, top);
  for (const [i, c] of best.entries()) {
    const m = Object.entries(c.metrics).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(", ");
    const place = "gripShift" in c ? `shift [${c.gripShift.join(", ")}] pitch ${c.gripPitchDegrees}` : `wrist [${c.leftHand.position.join(", ")}]`;
    console.log(`#${i + 1} score ${c.score.toFixed(1)} ${place}: ${m}`);
  }
  mkdirSync(`${projectFolder}/review/grip/out`, { recursive: true });
  writeFileSync(`${projectFolder}/review/grip/out/${weapon}-${side}.json`, `${JSON.stringify(best, null, 1)}\n`);
  const pick = Number(option("--write"));
  if (pick) {
    writeStance(weapon, side, best[pick - 1]!);
    console.log(`Wrote candidate #${pick} into look.json, firstPerson.stances.${weapon}.`);
  }
  console.log(`${((Date.now() - started) / 1000).toFixed(1)} s. Wrote review/grip/out/${weapon}-${side}.json.`);
}
