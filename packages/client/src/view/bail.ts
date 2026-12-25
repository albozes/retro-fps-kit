import { Quaternion, Vector3 } from "three";
import type { Object3D } from "three";
import tuning from "../data/animation.json" with { type: "json" };
import { turnLimbs } from "./dazed.ts";
import type { LimbTurns } from "./dazed.ts";
import { findBone } from "./handPose.ts";

/**
 * A beaten person who does not stay where he fell (`bail` in animation.json): he gets up, holds his dizzy head, rolls
 * away in a ball and sits down with stars. A module gives the pose of each moment (`ViewPart.leave`), for example for an
 * enemy who hops off a train. It is a pose in code, as the sit-down in dazed.ts, so it works on each character of the
 * shared rig.
 */
const bail = tuning.bail;

/** The number of somersaults, and the share of the roll at which he starts to sit. */
export const { turns: bailTurns, sitFrom: bailSitFrom } = bail;

export interface BailPose {
  /** How far he is still down: 1 lies or sits as after the last hit, 0 stands. */
  readonly down: number;
  /** How far his hands are on his head. */
  readonly head: number;
  /** How far he is rolled into a ball. */
  readonly tuck: number;
  /** The forward turn of the whole body, in radians. */
  readonly roll: number;
  /** The share of the sit-down. */
  readonly sit: number;
  /** The time in his walk, in seconds, or undefined when he does not walk. */
  readonly walk?: number;
}

const center = new Vector3();
const place = new Vector3();
const turn = new Quaternion();
const X = new Vector3(1, 0, 0);

/** Poses the arms and the legs over the clip pose. */
export function poseBail(root: Object3D, pose: BailPose): void {
  if (pose.head > 0) turnLimbs(root, bail.headLimbs as unknown as LimbTurns, pose.head);
  if (pose.tuck > 0) {
    root.updateWorldMatrix(true, true);
    const pelvis = findBone(root, "pelvis");
    root.worldToLocal(pelvis.getWorldPosition(place));
    place.y += (bail.tuckHeight - place.y) * pose.tuck;
    pelvis.position.copy(pelvis.parent!.worldToLocal(root.localToWorld(place)));
    turnLimbs(root, bail.tuckLimbs as unknown as LimbTurns, pose.tuck);
  }
}

/** Turns the whole body forward around the middle of the ball. Call it after the place and the yaw of the root are set. */
export function rollBody(root: Object3D, roll: number): void {
  if (roll === 0) return;
  center.set(0, bail.tuckHeight, 0);
  root.quaternion.multiply(turn.setFromAxisAngle(X, -roll));
  root.position.y += bail.tuckHeight;
  root.position.sub(center.applyQuaternion(root.quaternion));
}
