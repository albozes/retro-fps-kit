import { Quaternion, Vector3 } from "three";
import type { Object3D } from "three";
import type { BodyShape } from "./bodyShape.ts";

/** Clavicle, upper arm, forearm and hand. Each bone is the child of the one before. */
export interface ArmChain {
  readonly clavicle: Object3D;
  readonly upper: Object3D;
  readonly lower: Object3D;
  readonly hand: Object3D;
}

const Y_AXIS = new Vector3(0, 1, 0);
const collarbone = new Vector3();
const toShoulder = new Vector3();
const toGoal = new Vector3();
const axis = new Vector3();
const moved = new Vector3();
const shoulder = new Vector3();
const elbow = new Vector3();
const wrist_ = new Vector3();
const toTarget = new Vector3();
const side = new Vector3();
const newElbow = new Vector3();
const from = new Vector3();
const to = new Vector3();
const turn = new Quaternion();
const parentTurn = new Quaternion();
const worldTurn = new Quaternion();

/*
 * Fast reads for the solver. `Object3D.getWorldPosition` and `getWorldQuaternion` compute the world matrix of the
 * bone and of each parent up to the scene again at each call, and `updateWorldMatrix(false, true)` computes each
 * finger bone again. The wrist search calls them some hundred times for one arm. With 14 guards this was half of
 * the frame time, and the game ran at about 1 frame per second on a phone. The solver keeps
 * the world matrices of its three bones current by itself (`refresh`) and reads them directly. The results are
 * the same.
 */
const unusedPosition = new Vector3();
const unusedScale = new Vector3();
/** The world position of a bone with a current world matrix. */
const positionOf = (bone: Object3D, target: Vector3) => target.setFromMatrixPosition(bone.matrixWorld);
/** The world rotation of a bone with a current world matrix. */
function rotationOf(bone: Object3D, target: Quaternion): Quaternion {
  bone.matrixWorld.decompose(unusedPosition, target, unusedScale);
  return target;
}
/** Makes the world matrices of the arm bones current, from the given bone down to the hand. Not the fingers. */
function refresh(chain: ArmChain, from: "upper" | "lower" | "hand"): void {
  if (from === "upper") chain.upper.updateWorldMatrix(false, false);
  if (from !== "hand") chain.lower.updateWorldMatrix(false, false);
  chain.hand.updateWorldMatrix(false, false);
}
/** `turnInWorld` for an arm bone inside the solver: the parent has a current world matrix. The caller calls `refresh`. */
function turnArmBone(bone: Object3D, rotation: Quaternion): void {
  rotationOf(bone.parent!, parentTurn);
  bone.quaternion.premultiply(parentTurn).premultiply(rotation).premultiply(parentTurn.invert());
}

/** Turns a bone by a rotation in world space, around the bone origin. */
export function turnInWorld(bone: Object3D, rotation: Quaternion): void {
  bone.parent!.getWorldQuaternion(parentTurn);
  // local' = parent⁻¹ · rotation · parent · local
  bone.quaternion.premultiply(parentTurn).premultiply(rotation).premultiply(parentTurn.invert());
  bone.updateWorldMatrix(false, true);
}

/** The roll of `child` around its own y axis, relative to `parent`, in radians. */
export function twistAngle(parent: Quaternion, child: Quaternion): number {
  const relative = parent.clone().invert().multiply(child);
  const sign = relative.w < 0 ? -1 : 1;
  return 2 * Math.atan2(sign * relative.y, sign * relative.w);
}

/** The wrist pose relative to the rest pose, in degrees. */
export interface Wrist {
  /** The whole bend of the hand away from the forearm line. */
  readonly bend: number;
  /** The bend around the hand x axis. */
  readonly bendX: number;
  /** The bend around the hand z axis. */
  readonly bendZ: number;
  /** The roll of the hand around its own y axis. */
  readonly twist: number;
}

const DEGREES = 180 / Math.PI;
const relative = new Quaternion();
const swing = new Quaternion();

/**
 * The pose of the wrist: the local turn of the hand relative to `rest` (its local turn in the rest pose),
 * split into a roll around the hand y axis and a bend.
 */
export function wristPose(hand: Object3D, rest: Quaternion): Wrist {
  relative.copy(rest).invert().multiply(hand.quaternion);
  if (relative.w < 0) relative.set(-relative.x, -relative.y, -relative.z, -relative.w);
  const twist = 2 * Math.atan2(relative.y, relative.w);
  // relative = swing · twist, so swing = relative · twist⁻¹.
  swing.copy(relative).multiply(turn.setFromAxisAngle(Y_AXIS, -twist));
  if (swing.w < 0) swing.set(-swing.x, -swing.y, -swing.z, -swing.w);
  return {
    bend: 2 * Math.acos(Math.min(1, swing.w)) * DEGREES,
    bendX: 2 * Math.atan2(swing.x, swing.w) * DEGREES,
    bendZ: 2 * Math.atan2(swing.z, swing.w) * DEGREES,
    twist: twist * DEGREES,
  };
}

/** How far the clavicle may help, when the target is out of easy reach. */
export interface Reach {
  /** Part of the arm length the arm may stretch to (1 is straight). */
  readonly arm: number;
  /** The largest clavicle turn, in radians. */
  readonly clavicle: number;
}

/**
 * Turns the clavicle so that the shoulder comes nearer to the target, like a shoulder that moves forward.
 * It turns only when the target is farther than `reach.arm` of the arm length, and only as far as needed.
 */
function reachWithClavicle(chain: ArmChain, position: Vector3, armLength: number, reach: Reach): void {
  chain.clavicle.getWorldPosition(collarbone);
  chain.upper.getWorldPosition(shoulder);
  const limit = armLength * reach.arm;
  if (shoulder.distanceTo(position) <= limit) return;
  toShoulder.subVectors(shoulder, collarbone);
  toGoal.subVectors(position, collarbone);
  axis.crossVectors(toShoulder, toGoal);
  if (axis.lengthSq() < 1e-12) return;
  axis.normalize();
  const distanceAfter = (angle: number) =>
    moved.copy(toShoulder).applyAxisAngle(axis, angle).add(collarbone).distanceTo(position);
  // Bisection: the smallest turn that brings the target into reach.
  let low = 0;
  let high = Math.min(reach.clavicle, toShoulder.angleTo(toGoal));
  if (distanceAfter(high) > limit) low = high;
  for (let i = 0; i < 12 && high - low > 1e-4; i += 1) {
    const middle = (low + high) / 2;
    if (distanceAfter(middle) > limit) low = middle;
    else high = middle;
  }
  turnInWorld(chain.clavicle, turn.setFromAxisAngle(axis, high));
}

/** How far a wrist may bend and roll away from the rest pose, in degrees. Real wrists can do more, but it looks wrong. */
export interface WristLimits {
  /** Toward the palm. */
  readonly flexion: number;
  /** Toward the back of the hand. */
  readonly extension: number;
  /** Toward the thumb. */
  readonly radial: number;
  /** Toward the little finger. */
  readonly ulnar: number;
  /** Roll of the hand around its own axis. The forearm takes the rest of the roll. */
  readonly twist: number;
}

/** What the solver needs to keep a wrist natural. */
export interface WristFit {
  /** The local turn of the hand in the rest pose. */
  readonly rest: Quaternion;
  /** In the rig, a hand turn around +z bends the right hand toward the palm and the left hand toward the back. */
  readonly side: "l" | "r";
  readonly limits: WristLimits;
  /**
   * A world direction for the elbow, away from the shoulder-to-hand line, and the cost weight per radian squared.
   * First person gives "down", so the elbow and the upper arm stay below the view. Without it, only the wrist counts.
   */
  readonly pole?: { readonly direction: Vector3; readonly weight: number };
  /**
   * A world direction for the elbow at swivel 0. Without it, the search starts from the elbow of the clip. A
   * third-person hold gives "down": the pistol clip has the elbow out to the side, and the search reaches only
   * `MAX_SWIVEL` from its start.
   */
  readonly elbowStart?: Vector3;
  /**
   * The torso of the character. The search keeps the elbow and the forearm (a round part of `radius` meters) out of
   * it: the cost is `weight` times the squared depth in meters, summed over points along the forearm.
   */
  readonly body?: { readonly shape: BodyShape; readonly radius: number; readonly weight: number };
  /**
   * Points of a held object in world space (the weapon in the hand, without its grip). The search keeps the forearm,
   * a round part of `radius` meters, away from them: the cost is `weight` times the squared depth of the deepest point.
   */
  readonly obstacle?: { readonly points: readonly Vector3[]; readonly radius: number; readonly weight: number };
  /** How far the elbow search turns from its start to each side, in degrees. Default `MAX_SWIVEL` (75). */
  readonly swivelDegrees?: number;
}

/** How many degrees the wrist is past its limits, added over all directions. 0 is a natural wrist. */
export function wristExcess(wrist: Wrist, side: "l" | "r", limits: WristLimits): number {
  const flexion = side === "r" ? wrist.bendZ : -wrist.bendZ;
  return (
    Math.max(0, flexion - limits.flexion) +
    Math.max(0, -flexion - limits.extension) +
    Math.max(0, wrist.bendX - limits.radial) +
    Math.max(0, -wrist.bendX - limits.ulnar) +
    Math.max(0, Math.abs(wrist.twist) - limits.twist)
  );
}

/** A wrist cost for the search: the excess counts most, then the bend, then a small cost for an elbow away from the clip. */
function wristCost(wrist: Wrist, fit: WristFit, swivel: number): number {
  const excess = wristExcess(wrist, fit.side, fit.limits);
  const { flexion, radial } = fit.limits;
  return excess * excess + 0.05 * ((wrist.bendZ / flexion) ** 2 + (wrist.bendX / radial) ** 2) + 0.2 * swivel * swivel;
}

const line = new Vector3();
const bent = new Vector3();
const wanted = new Vector3();

/** The cost of an elbow away from `fit.pole`: the angle around the shoulder-to-hand line, squared, times the weight. */
function poleCost(chain: ArmChain, position: Vector3, fit: WristFit): number {
  if (!fit.pole) return 0;
  positionOf(chain.upper, shoulder);
  positionOf(chain.lower, elbow);
  line.subVectors(position, shoulder).normalize();
  bent.subVectors(elbow, shoulder);
  bent.addScaledVector(line, -bent.dot(line));
  wanted.copy(fit.pole.direction).addScaledVector(line, -fit.pole.direction.dot(line));
  if (bent.lengthSq() < 1e-12 || wanted.lengthSq() < 1e-12) return 0;
  return fit.pole.weight * bent.angleTo(wanted) ** 2;
}

const along = new Vector3();
/** Points on the forearm (0 is the elbow, 1 is the wrist) that must stay out of the torso. */
const FOREARM_POINTS = [0, 0.25, 0.5, 0.75, 1];

/** The cost of an elbow or a forearm inside the torso (`fit.body`). */
function bodyCost(chain: ArmChain, fit: WristFit): number {
  if (!fit.body) return 0;
  positionOf(chain.lower, elbow);
  positionOf(chain.hand, wrist_);
  let sum = 0;
  for (const share of FOREARM_POINTS) {
    const depth = fit.body.shape.depth(along.lerpVectors(elbow, wrist_, share), fit.body.radius);
    sum += depth * depth;
  }
  return fit.body.weight * sum;
}

const segment = new Vector3();
const toPoint = new Vector3();
/** The cost of a forearm through a held object (`fit.obstacle`): the deepest object point inside the forearm. */
function obstacleCost(chain: ArmChain, fit: WristFit): number {
  if (!fit.obstacle) return 0;
  positionOf(chain.lower, elbow);
  positionOf(chain.hand, wrist_);
  segment.subVectors(wrist_, elbow);
  const lengthSq = Math.max(segment.lengthSq(), 1e-12);
  let deepest = 0;
  for (const point of fit.obstacle.points) {
    toPoint.subVectors(point, elbow);
    const share = Math.min(1, Math.max(0, toPoint.dot(segment) / lengthSq));
    const depth = fit.obstacle.radius - toPoint.addScaledVector(segment, -share).length();
    if (depth > deepest) deepest = depth;
  }
  return fit.obstacle.weight * deepest * deepest;
}

/** The elbow turns around the shoulder-to-hand line by up to this angle, to find a natural wrist. */
const MAX_SWIVEL = (75 * Math.PI) / 180;
const SWIVEL_STEPS = 10;
const savedUpper = new Quaternion();
const savedLower = new Quaternion();
const savedHand = new Quaternion();
const clipElbow = new Vector3();

/**
 * Two-bone IK: puts the hand at `position` with the world rotation `rotation`.
 * tools/blender/grips.py has the same steps for steps 0 to 5, so a grip without `wrist` looks the same in Blender.
 * 0. A target near the end of the reach turns the clavicle forward (see `reachWithClavicle`).
 * 1. The elbow stays in the plane of shoulder, target and the elbow of the clip.
 * 2. The elbow angle comes from the law of cosines.
 * 3. Upper arm and forearm turn by the smallest rotation.
 * 4. The forearm rolls by `twistShare` of the wrist roll. The mesh has no twist bones,
 *    so this spreads the roll over elbow and wrist.
 * 5. The hand takes the target rotation.
 * 6. With `wrist`: the elbow plane turns around the shoulder-to-hand line (step 1), and the solver keeps the turn
 *    that gives the most natural wrist (`WristLimits`), an elbow near `pole`, a forearm outside the torso (`body`) and outside a held object (`obstacle`). The forearm then takes all roll past the wrist twist limit.
 * A target out of reach gives a straight arm that points at it.
 */
export function solveArm(
  chain: ArmChain,
  position: Vector3,
  rotation: Quaternion,
  twistShare: number,
  reach?: Reach,
  wrist?: WristFit,
): void {
  const { upper, lower, hand } = chain;
  chain.clavicle.updateWorldMatrix(true, true);
  upper.getWorldPosition(shoulder);
  lower.getWorldPosition(elbow);
  hand.getWorldPosition(wrist_);
  const a = elbow.distanceTo(shoulder);
  const b = wrist_.distanceTo(elbow);
  if (reach) reachWithClavicle(chain, position, a + b, reach);
  if (!wrist) {
    solveAt(chain, position, rotation, twistShare, a, b, 0);
    upper.updateWorldMatrix(false, true);
    return;
  }
  wrist.body?.shape.prepare();
  const maxSwivel = wrist.swivelDegrees === undefined ? MAX_SWIVEL : (wrist.swivelDegrees * Math.PI) / 180;
  positionOf(upper, shoulder);
  positionOf(lower, clipElbow);
  savedUpper.copy(upper.quaternion);
  savedLower.copy(lower.quaternion);
  savedHand.copy(hand.quaternion);
  const tryAt = (swivel: number) => {
    upper.quaternion.copy(savedUpper);
    lower.quaternion.copy(savedLower);
    hand.quaternion.copy(savedHand);
    refresh(chain, "upper");
    solveAt(chain, position, rotation, twistShare, a, b, swivel, wrist);
    return wristCost(wristPose(hand, wrist.rest), wrist, swivel) + poleCost(chain, position, wrist) + bodyCost(chain, wrist) + obstacleCost(chain, wrist);
  };
  // A coarse search, then a finer one around the best turn.
  let best = 0;
  let bestCost = tryAt(0);
  const step = maxSwivel / SWIVEL_STEPS;
  for (let i = -SWIVEL_STEPS; i <= SWIVEL_STEPS; i += 1) {
    const cost = i === 0 ? bestCost : tryAt(i * step);
    if (cost < bestCost) [best, bestCost] = [i * step, cost];
  }
  const centre = best;
  for (const offset of [-0.5, -0.25, 0.25, 0.5]) {
    const swivel = Math.min(maxSwivel, Math.max(-maxSwivel, centre + offset * step));
    const cost = tryAt(swivel);
    if (cost < bestCost) [best, bestCost] = [swivel, cost];
  }
  tryAt(best);
  // The search kept only the three arm bones current. Now the fingers and all other children follow.
  upper.updateWorldMatrix(false, true);
}

/**
 * Steps 1 to 5 of `solveArm`, with the elbow plane turned by `swivel` radians. The world matrices of the three arm
 * bones are current at the start and at the end. The children of the bones (fingers) are not updated here.
 */
function solveAt(
  chain: ArmChain,
  position: Vector3,
  rotation: Quaternion,
  twistShare: number,
  a: number,
  b: number,
  swivel: number,
  wrist?: WristFit,
): void {
  const { upper, lower, hand } = chain;
  positionOf(upper, shoulder);
  positionOf(lower, elbow);
  toTarget.subVectors(position, shoulder);
  const d = Math.min(Math.max(toTarget.length(), Math.abs(a - b) + 1e-4), a + b - 1e-4);
  toTarget.normalize();
  if (wrist?.elbowStart) side.copy(wrist.elbowStart);
  else side.subVectors(elbow, shoulder);
  side.addScaledVector(toTarget, -side.dot(toTarget));
  if (side.lengthSq() < 1e-12) side.set(0, -1, 0);
  side.normalize();
  if (swivel !== 0) side.applyAxisAngle(toTarget, swivel);
  const cos = (a * a + d * d - b * b) / (2 * a * d);
  newElbow
    .copy(shoulder)
    .addScaledVector(toTarget, a * cos)
    .addScaledVector(side, a * Math.sqrt(Math.max(0, 1 - cos * cos)));

  from.subVectors(elbow, shoulder).normalize();
  to.subVectors(newElbow, shoulder).normalize();
  turnArmBone(upper, turn.setFromUnitVectors(from, to));
  refresh(chain, "upper");

  positionOf(lower, elbow);
  positionOf(hand, wrist_);
  from.subVectors(wrist_, elbow).normalize();
  to.subVectors(position, elbow).normalize();
  turnArmBone(lower, turn.setFromUnitVectors(from, to));
  refresh(chain, "lower");

  let roll: number;
  if (wrist) {
    // The hand roll without a forearm roll. The wrist keeps its share, up to its limit. The forearm takes the rest.
    rotationOf(lower, worldTurn);
    hand.quaternion.copy(worldTurn.invert().multiply(rotation));
    const twist = (wristPose(hand, wrist.rest).twist * Math.PI) / 180;
    const limit = (wrist.limits.twist * Math.PI) / 180;
    const kept = Math.min(limit, Math.max(-limit, twist * (1 - twistShare)));
    roll = twist - kept;
  } else {
    roll = twistAngle(rotationOf(lower, worldTurn), rotation) * twistShare;
  }
  lower.quaternion.multiply(turn.setFromAxisAngle(Y_AXIS, roll));
  refresh(chain, "lower");

  rotationOf(lower, worldTurn);
  hand.quaternion.copy(worldTurn.invert().multiply(rotation));
  refresh(chain, "hand");
}
