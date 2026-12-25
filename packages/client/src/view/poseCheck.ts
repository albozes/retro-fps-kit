/**
 * Measures the quality of a character pose with numbers, not by eye.
 *
 * Input: the skinned body in the rest pose and in the pose, the body part of each vertex,
 * the bone frames, and the held props (weapons) in the same space. Output:
 *   - penetration: how deep the vertices of one part lie inside another part that may not touch it
 *     (a forearm in the torso, a hand in the head), and how deep a prop lies inside the body;
 *   - stretch: edge length in the pose divided by the edge length in the rest pose (bad weights pull the skin);
 *   - joints: elbow and knee bend, bend out of the hinge plane, and twist of the lower bone.
 * Each value outside the limits of `poseCheck.json` gives a failure line.
 *
 * Inside or outside: each bone has a body volume, measured once in the rest pose. The volume is the skin radius
 * around the bone axis (+y of the bone) in `slices` along the axis and `directions` around it: the median radius of
 * the vertices of the bone in each cell. In the pose the volume moves with its bone. A vertex of another part lies
 * inside when its radius is smaller than the radius of its cell. The depth is the difference.
 * This test does not use the triangles, so open, folded and flipped faces of a generated mesh do not change it.
 *
 * Pure math: no DOM and no renderer. The asset tests and the browser probe use the same code.
 */
import { Quaternion, Vector3 } from "three";
import limits from "../data/poseCheck.json" with { type: "json" };

export type Vec3 = readonly [number, number, number];
export type Quat = readonly [number, number, number, number];

export interface BoneFrame {
  readonly position: Vec3;
  readonly quaternion: Quat;
}

export interface Prop {
  readonly name: string;
  /** xyz of each vertex, in the space of `posed`. */
  readonly positions: ArrayLike<number>;
  readonly index: ArrayLike<number>;
}

export interface PoseSample {
  readonly name: string;
  /** xyz of each vertex in the rest pose. */
  readonly rest: ArrayLike<number>;
  /** xyz of each vertex in the pose. */
  readonly posed: ArrayLike<number>;
  readonly index: ArrayLike<number>;
  /** Index into PART_NAMES of each vertex. */
  readonly part: ArrayLike<number>;
  /** Index into volumeBones of each vertex: the bone whose body volume holds the vertex. */
  readonly volume: ArrayLike<number>;
  readonly volumeBones: readonly string[];
  readonly props: readonly Prop[];
  /** Bone frames in the pose and in the rest pose, in the space of the vertices. */
  readonly bones: Readonly<Record<string, BoneFrame>>;
  readonly restBones: Readonly<Record<string, BoneFrame>>;
}

export interface Penetration {
  /** "<part> in <part>" or "<prop> in <part>". */
  readonly pair: string;
  readonly maxDepth: number;
  /** Vertices deeper than limits.penetration.count. */
  readonly vertices: number;
  /** The deepest vertex. */
  readonly at: Vec3;
  /** Unit direction out of the volume at the deepest vertex: from the bone axis of the other part to the vertex. */
  readonly push: Vec3;
}

export interface Stretch {
  readonly part: string;
  readonly min: number;
  readonly max: number;
}

export interface JointAngles {
  readonly joint: string;
  readonly bend: number;
  readonly outOfPlane: number;
  readonly twist: number;
}

export interface PoseReport {
  readonly name: string;
  readonly penetrations: readonly Penetration[];
  readonly stretch: readonly Stretch[];
  readonly joints: readonly JointAngles[];
  /** One line for each value outside the limits. Empty when the pose is good. */
  readonly failures: readonly string[];
}

export const PART_NAMES: readonly string[] = Object.keys(limits.parts);
const PART_PATTERNS = PART_NAMES.map((name) => new RegExp((limits.parts as Record<string, string>)[name]!));
const HANDS = ["hand_l", "hand_r"].map((name) => PART_NAMES.indexOf(name));

/** The body part of a bone name, or -1. */
export function partOfBone(bone: string): number {
  return PART_PATTERNS.findIndex((pattern) => pattern.test(bone));
}

const VOLUME_MERGE = limits.volumes.merge.map(([pattern, to]) => [new RegExp(pattern!), to!] as const);

/** The bone whose volume holds the vertices of a bone: the bone itself, or the bone of a merge rule (finger to hand). */
export function volumeOfBone(bone: string): string {
  for (const [pattern, to] of VOLUME_MERGE) if (pattern.test(bone)) return bone.replace(pattern, to);
  return bone;
}

export interface SkinLabels {
  readonly part: Uint8Array;
  readonly volume: Uint16Array;
  readonly volumeBones: string[];
}

/**
 * The part and the volume bone of each vertex, from the bone with the largest weight.
 * `joints` and `weights` have 4 values per vertex. A bone without a part stops with an error.
 */
export function skinLabels(boneNames: readonly string[], joints: ArrayLike<number>, weights: ArrayLike<number>): SkinLabels {
  const boneParts = boneNames.map((name) => partOfBone(name));
  const volumeBones: string[] = [];
  const boneVolume = boneNames.map((name) => {
    const volume = volumeOfBone(name);
    if (!volumeBones.includes(volume)) volumeBones.push(volume);
    return volumeBones.indexOf(volume);
  });
  const count = joints.length / 4;
  const part = new Uint8Array(count);
  const volume = new Uint16Array(count);
  for (let v = 0; v < count; v++) {
    let best = 0;
    for (let k = 1; k < 4; k++) if (weights[v * 4 + k]! > weights[v * 4 + best]!) best = k;
    const bone = joints[v * 4 + best]!;
    const p = boneParts[bone];
    if (p === undefined || p < 0) throw new Error(`Bone "${boneNames[bone]}" has skin weights but no part in poseCheck.json.`);
    part[v] = p;
    volume[v] = boneVolume[bone]!;
  }
  return { part, volume, volumeBones };
}

/** Bit mask of the parts that may not touch each part. */
function forbiddenMasks(): number[] {
  const allowed = PART_NAMES.map((_, index) => 1 << index);
  for (const [a, b] of limits.touching) {
    const i = PART_NAMES.indexOf(a!);
    const j = PART_NAMES.indexOf(b!);
    if (i < 0 || j < 0) throw new Error(`poseCheck.json: unknown part in touching pair ${a}, ${b}.`);
    allowed[i]! |= 1 << j;
    allowed[j]! |= 1 << i;
  }
  const all = (1 << PART_NAMES.length) - 1;
  return allowed.map((mask) => all & ~mask);
}

// --- body volumes -----------------------------------------------------------------------------

/** The body volume of one bone (see the file head). `bodyShape.ts` uses it for the arm IK too. */
export interface Volume {
  readonly bone: string;
  readonly part: number;
  /** Axis range of the vertices of the bone, in bone space. */
  readonly low: number;
  readonly high: number;
  /** Median radius of each cell (slice * directions + direction). 0: no skin in the cell. */
  readonly radius: Float64Array;
  /** The largest distance of a cell corner from the bone head, for a quick test. */
  readonly reach: number;
}

function median(values: number[]): number {
  values.sort((a, b) => a - b);
  const mid = values.length >> 1;
  return values.length % 2 === 1 ? values[mid]! : (values[mid - 1]! + values[mid]!) / 2;
}

/** Bone space of a point: the bone head is the origin, +y is the bone axis. */
function toBone(frame: BoneFrame, x: number, y: number, z: number, out: Vector3): Vector3 {
  return out
    .set(x - frame.position[0], y - frame.position[1], z - frame.position[2])
    .applyQuaternion(new Quaternion(frame.quaternion[0], frame.quaternion[1], frame.quaternion[2], frame.quaternion[3]).invert());
}

function cell(local: Vector3, volume: Volume): { index: number; radius: number } | undefined {
  const { slices, directions } = limits.volumes;
  if (local.y < volume.low || local.y > volume.high) return undefined;
  const slice = Math.min(slices - 1, Math.floor(((local.y - volume.low) / (volume.high - volume.low || 1)) * slices));
  const angle = Math.atan2(local.z, local.x) / (2 * Math.PI) + 0.5;
  const direction = Math.min(directions - 1, Math.floor(angle * directions));
  return { index: slice * directions + direction, radius: Math.hypot(local.x, local.z) };
}

/** The volume of a bone from the points of its skin in bone space (rest pose), or `undefined` for too few points. */
export function volumeOf(bone: string, points: readonly Vector3[]): Volume | undefined {
  const { slices, directions, minVertices, minPerCell } = limits.volumes;
  if (points.length < minVertices) return undefined;
  const low = Math.min(...points.map((p) => p.y));
  const high = Math.max(...points.map((p) => p.y));
  const shell: Volume = { bone, part: partOfBone(bone), low, high, radius: new Float64Array(slices * directions), reach: 0 };
  const cells = Array.from({ length: slices * directions }, (): number[] => []);
  for (const p of points) {
    const found = cell(p, shell)!;
    cells[found.index]!.push(found.radius);
  }
  cells.forEach((radii, i) => {
    if (radii.length >= minPerCell) shell.radius[i] = median(radii);
  });
  const widest = Math.max(...shell.radius);
  return { ...shell, reach: Math.hypot(widest, Math.max(Math.abs(low), Math.abs(high))) };
}

/** How deep a point in bone space lies inside a volume, or 0. */
export function depthInLocal(volume: Volume, local: Vector3): number {
  const found = cell(local, volume);
  if (!found) return 0;
  return Math.max(0, volume.radius[found.index]! - found.radius);
}

/** Measures the volume of each bone in the rest pose. */
function makeVolumes(sample: PoseSample): Volume[] {
  const members = sample.volumeBones.map((): number[] => []);
  for (let v = 0; v < sample.volume.length; v++) members[sample.volume[v]!]!.push(v);
  const volumes: Volume[] = [];
  sample.volumeBones.forEach((bone, b) => {
    const list = members[b]!;
    const frame = sample.restBones[bone];
    if (list.length >= limits.volumes.minVertices && !frame) throw new Error(`${sample.name}: the volume bone "${bone}" has no rest frame.`);
    if (!frame) return;
    const points = list.map((v) => toBone(frame, sample.rest[v * 3]!, sample.rest[v * 3 + 1]!, sample.rest[v * 3 + 2]!, new Vector3()));
    const volume = volumeOf(bone, points);
    if (volume) volumes.push(volume);
  });
  return volumes;
}

/** How deep a point lies inside a volume in the pose, or 0. */
function depthIn(volume: Volume, frame: BoneFrame, x: number, y: number, z: number, local: Vector3): number {
  const dx = x - frame.position[0], dy = y - frame.position[1], dz = z - frame.position[2];
  if (dx * dx + dy * dy + dz * dz > volume.reach * volume.reach) return 0;
  return depthInLocal(volume, toBone(frame, x, y, z, local));
}

/** Welds vertices at the same rest position, so a UV seam counts once. */
function weldVertices(rest: ArrayLike<number>): Uint32Array {
  const count = rest.length / 3;
  const weld = new Uint32Array(count);
  const seen = new Map<string, number>();
  for (let v = 0; v < count; v++) {
    const key = `${Math.round(rest[v * 3]! * 1e5)},${Math.round(rest[v * 3 + 1]! * 1e5)},${Math.round(rest[v * 3 + 2]! * 1e5)}`;
    const first = seen.get(key);
    if (first === undefined) seen.set(key, v);
    weld[v] = first ?? v;
  }
  return weld;
}

function penetrations(sample: PoseSample): Penetration[] {
  const { count } = limits.penetration;
  const forbidden = forbiddenMasks();
  const volumes = makeVolumes(sample);
  const frames = volumes.map((volume) => {
    const frame = sample.bones[volume.bone];
    if (!frame) throw new Error(`${sample.name}: the volume bone "${volume.bone}" has no pose frame.`);
    return frame;
  });
  const found = new Map<string, { maxDepth: number; vertices: number; at: Vec3; push: Vec3 }>();
  const local = new Vector3();
  const test = (name: string, x: number, y: number, z: number, allowed: (part: number) => boolean) => {
    let deepest = 0;
    let part = -1;
    let push: Vec3 = [0, 0, 0];
    volumes.forEach((volume, i) => {
      if (!allowed(volume.part)) return;
      const depth = depthIn(volume, frames[i]!, x, y, z, local);
      if (depth > deepest) {
        deepest = depth;
        part = volume.part;
        // `local` holds the point in bone space: its radial part, turned back to the space of the sample.
        const q = frames[i]!.quaternion;
        const out = new Vector3(local.x, 0, local.z).normalize().applyQuaternion(new Quaternion(q[0], q[1], q[2], q[3]));
        push = [out.x, out.y, out.z];
      }
    });
    if (deepest <= count) return;
    const pair = `${name} in ${PART_NAMES[part]}`;
    const entry = found.get(pair) ?? { maxDepth: 0, vertices: 0, at: [x, y, z] as Vec3, push };
    entry.vertices++;
    if (deepest > entry.maxDepth) {
      entry.maxDepth = deepest;
      entry.at = [x, y, z];
      entry.push = push;
    }
    found.set(pair, entry);
  };
  const weld = weldVertices(sample.rest);
  for (let v = 0; v < sample.posed.length / 3; v++) {
    if (weld[v] !== v) continue;
    const own = sample.part[v]!;
    test(PART_NAMES[own]!, sample.posed[v * 3]!, sample.posed[v * 3 + 1]!, sample.posed[v * 3 + 2]!, (part) => (forbidden[own]! & (1 << part)) !== 0);
  }
  for (const prop of sample.props) {
    for (let v = 0; v < prop.positions.length / 3; v++) {
      test(prop.name, prop.positions[v * 3]!, prop.positions[v * 3 + 1]!, prop.positions[v * 3 + 2]!, (part) => !HANDS.includes(part));
    }
  }
  return [...found].map(([pair, entry]) => ({ pair, ...entry })).sort((a, b) => b.maxDepth - a.maxDepth);
}

function stretches(sample: PoseSample): Stretch[] {
  const { minEdge, minChange } = limits.stretch;
  const lo = PART_NAMES.map(() => 1);
  const hi = PART_NAMES.map(() => 1);
  const { rest, posed, index, part } = sample;
  const length = (p: ArrayLike<number>, a: number, b: number) =>
    Math.hypot(p[a * 3]! - p[b * 3]!, p[a * 3 + 1]! - p[b * 3 + 1]!, p[a * 3 + 2]! - p[b * 3 + 2]!);
  for (let t = 0; t < index.length / 3; t++) {
    for (let k = 0; k < 3; k++) {
      const a = index[t * 3 + k]!, b = index[t * 3 + ((k + 1) % 3)]!;
      const before = length(rest, a, b);
      if (before < minEdge) continue;
      const after = length(posed, a, b);
      if (Math.abs(after - before) < minChange) continue;
      const ratio = after / before;
      const p = part[a]!;
      lo[p] = Math.min(lo[p]!, ratio);
      hi[p] = Math.max(hi[p]!, ratio);
    }
  }
  return PART_NAMES.map((name, p) => ({ part: name, min: lo[p]!, max: hi[p]! }));
}

const v3 = (value: Vec3) => new Vector3(value[0], value[1], value[2]);
const q4 = (value: Quat) => new Quaternion(value[0], value[1], value[2], value[3]);

/** Up, forward and the hinge axes from the rest pose: up from the pelvis to the head, forward from the heel to the toes. */
function restAxes(rest: PoseSample["restBones"]): { up: Vector3; forward: Vector3 } {
  const need = (name: string) => {
    const bone = rest[name];
    if (!bone) throw new Error(`The pose sample has no rest bone "${name}".`);
    return bone;
  };
  const up = v3(need("Head").position).sub(v3(need("pelvis").position)).normalize();
  const toes = v3(need("ball_l").position).sub(v3(need("foot_l").position));
  const forward = toes.addScaledVector(up, -toes.dot(up)).normalize();
  return { up, forward };
}

function degrees(radians: number): number {
  return (radians * 180) / Math.PI;
}

/** Bend, out-of-plane angle and twist of one hinge joint (upper bone, lower bone, end bone). */
function hinge(sample: PoseSample, upper: string, lower: string, end: string, bendToward: Vector3): JointAngles | undefined {
  const pose = sample.bones, rest = sample.restBones;
  if (!pose[upper] || !pose[lower] || !pose[end] || !rest[upper] || !rest[lower] || !rest[end]) return undefined;
  const restUpper = v3(rest[lower]!.position).sub(v3(rest[upper]!.position)).normalize();
  const axisRest = new Vector3().crossVectors(restUpper, bendToward).normalize();
  // The hinge axis turns with the upper bone. A second copy turns with the lower bone, for the twist.
  const upperTurn = q4(pose[upper]!.quaternion).multiply(q4(rest[upper]!.quaternion).invert());
  const lowerTurn = q4(pose[lower]!.quaternion).multiply(q4(rest[lower]!.quaternion).invert());
  const axis = axisRest.clone().applyQuaternion(upperTurn);
  const axisLower = axisRest.clone().applyQuaternion(lowerTurn);
  const a = v3(pose[lower]!.position).sub(v3(pose[upper]!.position)).normalize();
  const b = v3(pose[end]!.position).sub(v3(pose[lower]!.position)).normalize();
  const outOfPlane = degrees(Math.asin(Math.max(-1, Math.min(1, b.dot(axis)))));
  const inPlane = b.clone().addScaledVector(axis, -b.dot(axis)).normalize();
  const bend = degrees(Math.atan2(new Vector3().crossVectors(a, inPlane).dot(axis), a.dot(inPlane)));
  // Twist: the two copies of the hinge axis, seen along the lower bone.
  const u = axis.clone().addScaledVector(b, -axis.dot(b)).normalize();
  const w = axisLower.clone().addScaledVector(b, -axisLower.dot(b)).normalize();
  const twist = degrees(Math.atan2(new Vector3().crossVectors(u, w).dot(b), u.dot(w)));
  return { joint: lower, bend, outOfPlane, twist };
}

function jointAngles(sample: PoseSample): JointAngles[] {
  const { forward } = restAxes(sample.restBones);
  const back = forward.clone().negate();
  const out: (JointAngles | undefined)[] = [];
  for (const s of ["l", "r"]) {
    out.push(hinge(sample, `upperarm_${s}`, `lowerarm_${s}`, `hand_${s}`, forward));
    out.push(hinge(sample, `thigh_${s}`, `calf_${s}`, `foot_${s}`, back));
  }
  return out.filter((entry): entry is JointAngles => entry !== undefined);
}

/** Measures one pose. */
export function checkPose(sample: PoseSample): PoseReport {
  const vertices = sample.posed.length / 3;
  if (sample.rest.length !== sample.posed.length || sample.part.length !== vertices || sample.volume.length !== vertices) {
    throw new Error(`${sample.name}: rest, posed, part and volume do not have the same vertex count.`);
  }
  const report = {
    name: sample.name,
    penetrations: penetrations(sample),
    stretch: stretches(sample),
    joints: jointAngles(sample),
  };
  return { ...report, failures: failures(report) };
}

function failures(report: Omit<PoseReport, "failures">): string[] {
  const lines: string[] = [];
  const cm = (m: number) => `${(m * 100).toFixed(1)} cm`;
  for (const p of report.penetrations) {
    if (p.maxDepth > limits.penetration.fail) lines.push(`${p.pair}: ${cm(p.maxDepth)} deep (${p.vertices} vertices)`);
  }
  for (const s of report.stretch) {
    if (s.max > limits.stretch.max) lines.push(`${s.part}: skin stretched to ${s.max.toFixed(2)}x`);
    if (s.min < limits.stretch.min) lines.push(`${s.part}: skin squeezed to ${s.min.toFixed(2)}x`);
  }
  for (const j of report.joints) {
    const kind = j.joint.startsWith("lowerarm") ? limits.joints.elbow : limits.joints.knee;
    const name = j.joint.startsWith("lowerarm") ? `elbow ${j.joint.slice(-1)}` : `knee ${j.joint.slice(-1)}`;
    if (j.bend < kind.minBend) lines.push(`${name}: bent ${j.bend.toFixed(0)} degrees the wrong way`);
    if (j.bend > kind.maxBend) lines.push(`${name}: bent ${j.bend.toFixed(0)} degrees`);
    if (Math.abs(j.outOfPlane) > kind.maxOutOfPlane) lines.push(`${name}: ${j.outOfPlane.toFixed(0)} degrees out of its hinge plane`);
  }
  return lines;
}
