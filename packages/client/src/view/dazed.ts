import { Quaternion, Vector3 } from "three";
import type { Object3D } from "three";
import tuning from "../data/animation.json" with { type: "json" };
import { turnInWorld } from "./armIk.ts";
import { findBone, turnBoneInRoot } from "./handPose.ts";

/**
 * The sit-down of a beaten guard (`dazed` in animation.json): the legs fly out, he lands on his seat and sits there with
 * hanging arms, while his head goes round. It is a pose in code and not a clip, so it works on each character of the
 * shared rig. Character space: x right, y up, -z forward.
 */
const dazed = tuning.dazed;
const DEG = Math.PI / 180;
const X = new Vector3(1, 0, 0);
const Z = new Vector3(0, 0, 1);

const from = new Vector3();
const to = new Vector3();
const end = new Vector3();
const change = new Quaternion();
const none = new Quaternion();
const rootTurn = new Quaternion();

/** The bones that the pose turns. The character view starts them from the clip pose in each frame. */
export const DAZED_BONES = ["pelvis", "spine_01", "spine_02", "spine_03", "neck_01", "Head", "thigh_l", "calf_l", "foot_l", "thigh_r", "calf_r", "foot_r", "upperarm_l", "lowerarm_l", "hand_l", "upperarm_r", "lowerarm_r", "hand_r"];

/** How far the sit-down is, `seconds` after the last hit: 0 stands, 1 sits. */
export function sitShare(seconds: number): number {
  return Math.min(1, Math.max(0, seconds / dazed.fallSeconds)) ** 2;
}

/** The height of the hop after the landing, in meters. */
export function sitHop(seconds: number): number {
  const part = (seconds - dazed.fallSeconds) / dazed.hopSeconds;
  return part > 0 && part < 1 ? dazed.hopMeters * Math.sin(part * Math.PI) : 0;
}

/** `most`: the largest share of the sit-down (a boarder who gets up goes back to 0, bail.ts). */
export function poseDazed(root: Object3D, seconds: number, phase: number, most = 1): void {
  const share = Math.min(most, sitShare(seconds));
  if (share <= 0) return;
  root.updateWorldMatrix(true, true);
  root.getWorldQuaternion(rootTurn);

  const pelvis = findBone(root, "pelvis");
  root.worldToLocal(pelvis.getWorldPosition(from));
  const height = from.y + (dazed.seatHeight - from.y) * share + sitHop(seconds);
  root.localToWorld(to.set(from.x, height, from.z + dazed.backMeters * share));
  pelvis.position.copy(pelvis.parent!.worldToLocal(to));
  turnBoneInRoot(root, pelvis, X, dazed.pelvisBackDegrees * DEG * share);

  // The slump, and the slow circle of the upper body and the head.
  const angle = seconds * dazed.wobble.turnsPerSecond * Math.PI * 2 + phase * Math.PI * 2;
  const wobble = (name: string, forward: number, degrees: number) => {
    const bone = findBone(root, name);
    turnBoneInRoot(root, bone, X, (-forward + Math.sin(angle) * degrees) * DEG * share);
    turnBoneInRoot(root, bone, Z, Math.cos(angle) * degrees * DEG * share);
  };
  for (const name of ["spine_01", "spine_02", "spine_03"]) wobble(name, dazed.slumpDegrees / 3, dazed.wobble.bodyDegrees / 3);
  wobble("neck_01", dazed.headForwardDegrees / 2, dazed.wobble.headDegrees / 2);
  wobble("Head", dazed.headForwardDegrees / 2, dazed.wobble.headDegrees / 2);

  turnLimbs(root, dazed.limbs as unknown as LimbTurns, share);
}

/** A bone, the next joint, and the direction between them in character space. From the body to the hands and feet. */
export type LimbTurns = readonly (readonly [string, string, readonly [number, number, number]])[];

/** Turns each limb by `share` of the way to its direction. */
export function turnLimbs(root: Object3D, limbs: LimbTurns, share: number): void {
  root.updateWorldMatrix(true, true);
  root.getWorldQuaternion(rootTurn);
  for (const [name, child, direction] of limbs) {
    const bone = findBone(root, name);
    bone.updateWorldMatrix(true, true);
    bone.getWorldPosition(from);
    findBone(root, child).getWorldPosition(end).sub(from).normalize();
    to.set(...direction).normalize().applyQuaternion(rootTurn);
    turnInWorld(bone, change.setFromUnitVectors(end, to).slerp(none.identity(), 1 - share));
  }
  root.updateWorldMatrix(true, true);
}
