// The forearm in a headset. Only the hand is measured. The elbow follows from the head: it hangs beside the body, low.
import { Quaternion, Vector3 } from "three";
import type { Object3D } from "three";
import data from "../data/vr.json" with { type: "json" };

const { shoulder, forearm, upperArm, elbow: hang } = data.arm;

/** From the wrist to the elbow. `heading`: the turn of the head. `side`: 1 for the right arm, -1 for the left arm. */
export function elbowWay(wrist: Vector3, eye: Vector3, heading: Quaternion, side: 1 | -1): Vector3 {
  const back = new Vector3(0, 0, 1).applyQuaternion(heading);
  // Straight up or down, the top of the head shows the way.
  if (Math.hypot(back.x, back.z) < 0.2) back.set(0, back.y > 0 ? 1 : -1, 0).applyQuaternion(heading);
  back.setY(0).normalize();
  const right = new Vector3(back.z, 0, -back.x);
  const place = ([x, y, z]: number[]) => new Vector3(0, y, 0).addScaledVector(right, side * x!).addScaledVector(back, z!);
  const axis = place(shoulder).add(eye).sub(wrist);
  const far = Math.min(forearm + upperArm - 0.001, Math.max(Math.abs(forearm - upperArm) + 0.001, axis.length()));
  axis.normalize();
  const along = (forearm ** 2 - upperArm ** 2 + far ** 2) / (2 * far);
  const pole = place(hang);
  pole.addScaledVector(axis, -pole.dot(axis)).normalize();
  return axis.multiplyScalar(along).addScaledVector(pole, Math.sqrt(Math.max(0, forearm ** 2 - along ** 2))).normalize();
}

/** Swings the forearm around the wrist to the real elbow. The hand keeps its place and its turn. The upper arm goes along, else the sleeve tears. */
export function hangForearm(upper: Object3D, lower: Object3D, hand: Object3D, head: Object3D, side: 1 | -1): void {
  upper.updateWorldMatrix(true, true);
  const wrist = hand.getWorldPosition(new Vector3());
  const handTurn = hand.getWorldQuaternion(new Quaternion());
  const straight = lower.getWorldPosition(new Vector3()).sub(wrist).normalize();
  const way = elbowWay(wrist, head.getWorldPosition(new Vector3()), head.getWorldQuaternion(new Quaternion()), side);
  const swing = new Quaternion().setFromUnitVectors(straight, way);
  const lowerTurn = lower.getWorldQuaternion(new Quaternion()).premultiply(swing);
  const upperTurn = upper.getWorldQuaternion(new Quaternion()).premultiply(swing);
  const parent = upper.parent!;
  upper.position.copy(parent.worldToLocal(upper.getWorldPosition(new Vector3()).sub(wrist).applyQuaternion(swing).add(wrist)));
  upper.quaternion.copy(parent.getWorldQuaternion(new Quaternion()).invert().multiply(upperTurn));
  hand.quaternion.copy(lowerTurn.invert().multiply(handTurn));
  upper.updateWorldMatrix(false, true);
}
