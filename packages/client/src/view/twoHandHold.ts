// The third-person hold of a two-hand weapon: the weapon has a place in front of the chest that follows the aim,
// and arm IK puts both hands on it. No browser imports: tools/grip/thirdPerson.ts uses this module in Node.
import { Euler, Matrix4, Quaternion, Vector3 } from "three";
import type { BufferGeometry, Mesh, Object3D } from "three";
import tuning from "../data/animation.json" with { type: "json" };
import look from "@game/data/view/look.json" with { type: "json" };
import { solveArm, wristExcess, wristPose } from "./armIk.ts";
import type { ArmChain, WristFit, WristLimits } from "./armIk.ts";
import type { BodyShape } from "./bodyShape.ts";
import { turnFingers } from "./handPose.ts";
import { weaponToSocket } from "./weaponSocket.ts";
import type { FingerTurn } from "./handPose.ts";

/**
 * A third-person hold (`look.thirdPerson.holds.<weapon>`). The chest frame has its origin at the chest bone and the
 * axes of the character (x right, y up, -z forward), turned up and down with the aim. A one-hand weapon keeps the arm
 * of its clip: its hold has only the grip and the fingers.
 */
export interface HoldData {
  /** The right-hand socket (the right grip) in the chest frame, in meters. Two-hand weapons only. */
  readonly socket?: readonly number[];
  /** The weapon in the hand, as in first person (`weaponToSocket`): a shift in socket space and a pitch. */
  readonly gripShift?: readonly number[];
  readonly gripPitchDegrees?: number;
  /** Turns of the weapon from "level, along the aim", in degrees: nose up, nose to the left, roll to the right. */
  readonly turnDegrees?: readonly number[];
  /** The left-hand wrist point (socket axes, relative to the weapon origin) and turn (relative to the socket). */
  readonly leftHand?: { readonly position: readonly number[]; readonly rotation: readonly number[] };
  /** Finger turns of both hands, in order. The axes are in socket space. */
  readonly fingers?: readonly FingerTurn[];
  /**
   * A move of the weapon in the calm and the cast holds only, in meters, in the axes of the character (x right, y up,
   * -z forward). A long gun held high puts the right hand under the shoulder, and the bent arm then lifts the elbow
   * out to the side. A lower hold lets the elbow hang.
   */
  readonly calmShift?: readonly number[];
}

/** The bones of a character that a hold moves. */
export interface HoldRig {
  readonly root: Object3D;
  readonly body: Object3D;
  /** The chest bone: the origin of the chest frame. */
  readonly chest: Object3D;
  readonly right: ArmChain;
  readonly left: ArmChain;
  /** The weapon grip node (socketFit.ts): a child of the weapon socket bone of the right hand. */
  readonly socket: Object3D;
  /** The weapon model holder, a child of the socket. `applyGrip` places it. */
  readonly weapon: Object3D;
  readonly wrist: { readonly r: WristFit; readonly l: WristFit };
  /** The torso. With it, a hold whose hands would lie inside the body moves forward (`pushOut`). */
  readonly torso?: BodyShape;
}

export const CHEST_BONE = "spine_03";
const reach = { arm: tuning.gun.reach.arm, clavicle: (tuning.gun.reach.clavicleDegrees * Math.PI) / 180 };
export const WRIST_LIMITS: WristLimits = tuning.gun.wristLimits;
/** Socket axes (x right, y forward, z up) in the chest frame (x right, y up, -z forward). */
const X_AXIS = new Vector3(1, 0, 0);
const SOCKET_AXES = new Quaternion().setFromAxisAngle(X_AXIS, -Math.PI / 2);
const DEG = Math.PI / 180;

/** The arm IK of a third-person hold prefers an elbow that points down. See `WristFit.pole`. */
const ELBOW_DOWN = { direction: new Vector3(0, -1, 0), weight: 0.3 };

/**
 * The wrist fit of a third-person arm: the gun wrist limits, an elbow that prefers "down", and with `body` an elbow
 * and a forearm outside the torso (`animation.json` gun.armClearance).
 */
export function holdWristFit(side: "l" | "r", rest: Quaternion, body?: BodyShape): WristFit {
  const clearance = tuning.gun.armClearance;
  return {
    rest,
    side,
    limits: WRIST_LIMITS,
    pole: ELBOW_DOWN,
    elbowStart: ELBOW_DOWN.direction,
    ...(body ? { body: { shape: body, radius: body.forearm[side], weight: clearance.weight }, swivelDegrees: clearance.swivelDegrees } : {}),
  };
}

/** The place of the right hand of a calm guard with a one-hand weapon, for a character whose body is in the way of the normal place. */
export function calmHand(character: string | undefined): readonly number[] {
  const own = (look as { thirdPerson?: { calmHand?: Record<string, readonly number[] | undefined> } }).thirdPerson?.calmHand;
  return (character === undefined ? undefined : own?.[character]) ?? tuning.calm.oneHand.socket;
}

/** The place of the right hand while a character aims a one-hand weapon. Without it, the hand is where the clip has it. */
export function aimHand(character: string | undefined): readonly number[] | undefined {
  const own = (look as { thirdPerson?: { aimHand?: Record<string, readonly number[] | undefined> } }).thirdPerson?.aimHand;
  return character === undefined ? undefined : own?.[character];
}

const holds = (look as { thirdPerson?: { holds?: Record<string, HoldData | undefined> } }).thirdPerson?.holds ?? {};

/** The hold of a weapon in look.json, or `undefined`: then the right arm keeps the clip pose. */
export function holdData(weapon: string): HoldData | undefined {
  return holds[weapon];
}

const frame = new Matrix4();
const target = new Matrix4();
const handTarget = new Matrix4();
const position = new Vector3();
const turn = new Quaternion();
const scale = new Vector3();
const point = new Vector3();
const ONE = new Vector3(1, 1, 1);

/** The socket target of a hold in world space. The world matrices of the rig must be current. */
export function socketTarget(rig: HoldRig, pitch: number, data: HoldData, out = new Matrix4()): Matrix4 {
  rig.chest.getWorldPosition(position);
  rig.root.getWorldQuaternion(turn).multiply(new Quaternion().setFromAxisAngle(X_AXIS, pitch));
  frame.compose(position, turn, ONE);
  const [up = 0, left = 0, roll = 0] = (data.turnDegrees ?? []) as number[];
  // `turnDegrees` turns the weapon, not the hand: the grip pitch (the weapon tilted up in the hand) comes off the socket.
  const gripPitch = new Quaternion().setFromAxisAngle(X_AXIS, -(data.gripPitchDegrees ?? 0) * DEG);
  const weaponTurn = new Quaternion().setFromEuler(new Euler(up * DEG, left * DEG, -roll * DEG, "YXZ")).multiply(SOCKET_AXES).multiply(gripPitch);
  if (!data.socket) throw new Error("A two-hand hold needs `socket` (look.json, thirdPerson.holds).");
  return out.compose(new Vector3(...(data.socket as [number, number, number])), weaponTurn, ONE).premultiply(frame);
}

/**
 * Puts the weapon model holder in the socket: the grip shift and pitch of the hold (the default without them, as for
 * one-hand weapons). The holder turns weapon model space (-z forward) into socket space.
 */
export function applyGrip(weapon: Object3D, data: Pick<HoldData, "gripShift" | "gripPitchDegrees">): void {
  weaponToSocket(data.gripShift, data.gripPitchDegrees).invert().decompose(weapon.position, weapon.quaternion, weapon.scale);
  weapon.updateMatrix();
}

/**
 * The left-hand target of a hold in world space: the wrist point and turn. Without `leftHand`, the point is
 * `gripModel` (the `grip_l` point of the weapon, in model space). The world matrices must be current.
 */
export function leftTarget(rig: HoldRig, data: HoldData, gripModel: Vector3, defaultTurn: Quaternion): { position: Vector3; turn: Quaternion } {
  const hand = data.leftHand;
  // `leftHand.position` is in socket axes relative to the weapon origin: in model space that is (x, z, -y).
  const local = hand ? new Vector3(hand.position[0]!, hand.position[2]!, -hand.position[1]!) : gripModel.clone();
  const handTurn = hand ? new Quaternion(...(hand.rotation as [number, number, number, number])).normalize() : defaultTurn;
  return {
    position: local.applyMatrix4(rig.weapon.matrixWorld),
    turn: rig.socket.getWorldQuaternion(new Quaternion()).multiply(handTurn),
  };
}

/**
 * Puts both hands on a two-hand weapon: the weapon in the hand (`applyGrip`), the right hand (with the socket) on the
 * hold place, then the left hand on its grip, then the finger turns. `gripModel` is the left grip of the weapon in
 * model space, for a hold without `leftHand`. The bones must hold the clip pose of this frame. `clear`: the weapon
 * moves forward out of the torso (`pushOut`). The calm and the cast holds use it. The aim hold is the approved
 * reference and keeps its place.
 */
export function holdTwoHands(rig: HoldRig, pitch: number, data: HoldData, gripModel: Vector3, defaultTurn: Quaternion, clear = false): void {
  applyGrip(rig.weapon, data);
  if (clear && rig.torso) {
    // The push tests points near the hands. A forearm can still lie in the body after the arm search (a forearm
    // across the chest). Then the weapon moves further forward and the arms solve again from the same start.
    const { retries, retryStepMeters, retryDepthMeters } = tuning.gun.armClearance;
    saveArms(rig);
    for (let attempt = 0; ; attempt += 1) {
      placeRightHand(rig, pitch, data, gripModel, true, attempt * retryStepMeters);
      placeLeftHand(rig, data, gripModel, defaultTurn);
      if (attempt >= retries || forearmDepth(rig, rig.torso) <= retryDepthMeters) break;
      restoreArms(rig);
    }
  } else {
    placeRightHand(rig, pitch, data);
    placeLeftHand(rig, data, gripModel, defaultTurn);
  }
  if (data.fingers) {
    rig.root.updateWorldMatrix(true, true);
    turnFingers(rig.body, rig.socket, data.fingers);
  }
}

const savedArms: Quaternion[] = Array.from({ length: 8 }, () => new Quaternion());
const armBones = (rig: HoldRig) => [rig.right, rig.left].flatMap((chain) => [chain.clavicle, chain.upper, chain.lower, chain.hand]);
function saveArms(rig: HoldRig): void {
  armBones(rig).forEach((bone, i) => savedArms[i]!.copy(bone.quaternion));
}
function restoreArms(rig: HoldRig): void {
  armBones(rig).forEach((bone, i) => bone.quaternion.copy(savedArms[i]!));
}

const elbowPoint = new Vector3();
const wristPoint = new Vector3();
/** The deepest forearm point of both arms inside the torso, in meters. The world matrices must be current. */
function forearmDepth(rig: HoldRig, torso: BodyShape): number {
  torso.prepare();
  let deepest = 0;
  for (const side of ["r", "l"] as const) {
    const chain = side === "r" ? rig.right : rig.left;
    chain.lower.getWorldPosition(elbowPoint);
    chain.hand.getWorldPosition(wristPoint);
    for (const share of [0, 0.25, 0.5, 0.75, 1]) deepest = Math.max(deepest, torso.depth(armPoint.lerpVectors(elbowPoint, wristPoint, share), torso.forearm[side]));
  }
  return deepest;
}

/**
 * Puts the right hand (with the socket) on the socket place of a hold with arm IK. The weapon in the hand does not
 * change. The bones must hold the pose of this frame.
 */
export function placeRightHand(rig: HoldRig, pitch: number, data: HoldData, gripModel?: Vector3, clear = false, startPush = 0): void {
  rig.root.updateWorldMatrix(true, true);
  socketTarget(rig, pitch, data, target);
  if (clear && data.calmShift) {
    shift.set(...(data.calmShift as [number, number, number])).applyQuaternion(rig.root.getWorldQuaternion(turn));
    target.elements[12]! += shift.x;
    target.elements[13]! += shift.y;
    target.elements[14]! += shift.z;
  }
  if (clear && rig.torso) pushOut(rig, data, target, gripModel, startPush);
  // The hand is the socket target without the offset of the socket from the hand (the bone and the grip node).
  handTarget.copy(rig.right.hand.matrixWorld).invert().multiply(rig.socket.matrixWorld).invert().premultiply(target);
  handTarget.decompose(position, turn, scale);
  const points = tuning.gun.armClearance.weaponWeight > 0 ? weaponPoints(rig, target, position) : [];
  const fit = points.length > 0 ? { ...rig.wrist.r, obstacle: { points, radius: forearmRadius(rig), weight: tuning.gun.armClearance.weaponWeight } } : rig.wrist.r;
  solveArm(rig.right, position, turn, tuning.gun.twistShare, reach, fit);
}

/** Model-space vertices of each weapon mesh, at most `SAMPLE_POINTS` of them. */
const samples = new WeakMap<BufferGeometry, Vector3[]>();
const SAMPLE_POINTS = 400;
/** A forearm radius for a rig without a torso shape, in meters. */
const DEFAULT_FOREARM_RADIUS = 0.04;
const meshToHolder = new Matrix4();
const holderInverse = new Matrix4();
const pointWorld = new Matrix4();
const pool: Vector3[] = [];

function sampleOf(geometry: BufferGeometry): Vector3[] {
  let sample = samples.get(geometry);
  if (!sample) {
    const positions = geometry.getAttribute("position");
    const step = Math.max(1, Math.ceil(positions.count / SAMPLE_POINTS));
    sample = [];
    for (let index = 0; index < positions.count; index += step) sample.push(new Vector3().fromBufferAttribute(positions, index));
    samples.set(geometry, sample);
  }
  return sample;
}

/** The right forearm radius in meters: the sleeve of the torso shape, or a default. */
function forearmRadius(rig: HoldRig): number {
  if (!rig.torso) return DEFAULT_FOREARM_RADIUS;
  return rig.torso.forearm.r * armPoint.setFromMatrixColumn(rig.right.lower.matrixWorld, 0).length();
}

/**
 * The weapon points that the right forearm can reach, in world space, for the weapon socket at `socketWorld`: points
 * farther than `gripMeters` from the wrist (the grip in the hand does not count) and nearer than the forearm.
 * The world matrices of the weapon must be current. The returned vectors are reused by the next call.
 */
function weaponPoints(rig: HoldRig, socketWorld: Matrix4, wrist: Vector3): Vector3[] {
  const { gripMeters } = tuning.gun.armClearance;
  const forearm = rig.right.lower.getWorldPosition(armPoint).distanceTo(rig.right.hand.getWorldPosition(gripPoint));
  const far = forearm + forearmRadius(rig);
  holderInverse.copy(rig.weapon.matrixWorld).invert();
  const out: Vector3[] = [];
  rig.weapon.traverse((object) => {
    const mesh = object as Mesh;
    if (!mesh.isMesh) return;
    // The mesh in the holder, then the holder at the socket target.
    meshToHolder.multiplyMatrices(holderInverse, mesh.matrixWorld);
    pointWorld.multiplyMatrices(socketWorld, rig.weapon.matrix).multiply(meshToHolder);
    for (const local of sampleOf(mesh.geometry)) {
      const point = (pool[out.length] ??= new Vector3()).copy(local).applyMatrix4(pointWorld);
      const distance = point.distanceTo(wrist);
      if (distance > gripMeters && distance < far) out.push(point);
    }
  });
  return out;
}

const forward = new Vector3();
const gripPoint = new Vector3();
const leftPoint = new Vector3();
const middle = new Vector3();
const holder = new Matrix4();
const shift = new Vector3();
const shoulderR = new Vector3();
const shoulderL = new Vector3();
const armPoint = new Vector3();
/** The push also tests the forearm: the point this share of the way from each hand to its shoulder. */
const FOREARM_SHARE = 0.25;

/**
 * Moves a socket target forward (along the facing of the root, level) until the hands and the weapon between them
 * are out of the torso, by at most `gun.armClearance.maxPushMeters`. The arm search cannot fix a hand that lies
 * inside the body: the calm hold turned down by 42 degrees put the hands of the Baby Blue Blaster 10 cm into the belly.
 * `gripModel`: the left grip in weapon model space, for a hold without `leftHand`. Without it, only the right hand counts.
 */
function pushOut(rig: HoldRig, data: HoldData, socket: Matrix4, gripModel: Vector3 | undefined, startPush: number): void {
  const torso = rig.torso!;
  const { maxPushMeters, pushStepMeters } = tuning.gun.armClearance;
  const radius = Math.max(torso.forearm.l, torso.forearm.r);
  torso.prepare();
  forward.set(0, 0, -1).applyQuaternion(rig.root.getWorldQuaternion(turn));
  forward.y = 0;
  forward.normalize();
  const hand = data.leftHand;
  const leftLocal = hand ? leftPoint.set(hand.position[0]!, hand.position[2]!, -hand.position[1]!) : gripModel ? leftPoint.copy(gripModel) : undefined;
  // The weapon holder in the socket (`applyGrip` set its local matrix).
  rig.weapon.updateMatrix();
  rig.right.upper.getWorldPosition(shoulderR);
  rig.left.upper.getWorldPosition(shoulderL);
  for (let push = startPush; push <= maxPushMeters + 1e-9; push += pushStepMeters) {
    shift.copy(forward).multiplyScalar(push);
    gripPoint.setFromMatrixPosition(socket).add(shift);
    let depth = Math.max(torso.depth(gripPoint, radius), torso.depth(armPoint.lerpVectors(gripPoint, shoulderR, FOREARM_SHARE), radius));
    if (leftLocal) {
      holder.multiplyMatrices(socket, rig.weapon.matrix);
      const left = middle.copy(leftLocal).applyMatrix4(holder).add(shift);
      depth = Math.max(depth, torso.depth(left, radius), torso.depth(armPoint.lerpVectors(left, shoulderL, FOREARM_SHARE), radius));
      depth = Math.max(depth, torso.depth(left.add(gripPoint).multiplyScalar(0.5), radius));
    }
    if (depth <= 0 || push + pushStepMeters > maxPushMeters + 1e-9 || push === startPush && startPush >= maxPushMeters) {
      socket.elements[12]! += shift.x;
      socket.elements[13]! += shift.y;
      socket.elements[14]! += shift.z;
      return;
    }
  }
}

/** Puts the left hand on the grip of the weapon in the right hand (`leftTarget`) with arm IK. */
export function placeLeftHand(rig: HoldRig, data: HoldData, gripModel: Vector3, defaultTurn: Quaternion): void {
  rig.root.updateWorldMatrix(true, true);
  const left = leftTarget(rig, data, gripModel, defaultTurn);
  solveArm(rig.left, left.position, left.turn, tuning.gun.twistShare, reach, rig.wrist.l);
}

/** How well a hold fits, for tests and tools: hand distances to their targets (meters) and wrist excess (degrees). */
export function holdErrors(
  rig: HoldRig,
  pitch: number,
  data: HoldData,
  gripModel: Vector3,
  defaultTurn: Quaternion,
): { right: number; left: number; rightWrist: number; leftWrist: number } {
  rig.root.updateWorldMatrix(true, true);
  socketTarget(rig, pitch, data, target);
  const right = rig.socket.getWorldPosition(point).distanceTo(position.setFromMatrixPosition(target));
  const left = leftTarget(rig, data, gripModel, defaultTurn);
  return {
    right,
    left: rig.left.hand.getWorldPosition(point).distanceTo(left.position),
    rightWrist: wristExcess(wristPose(rig.right.hand, rig.wrist.r.rest), "r", WRIST_LIMITS),
    leftWrist: wristExcess(wristPose(rig.left.hand, rig.wrist.l.rest), "l", WRIST_LIMITS),
  };
}
