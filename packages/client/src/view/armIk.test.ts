import { Euler, Object3D, Quaternion, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { solveArm, twistAngle } from "./armIk.ts";
import type { ArmChain } from "./armIk.ts";

/** A left arm like the rig: shoulder at the side, bones along their own y axis, elbow a little bent. */
function makeArm(): ArmChain & { root: Object3D } {
  const root = new Object3D();
  root.rotation.set(0.2, 0.7, 0);
  root.position.set(1, 0, 2);
  const clavicle = new Object3D();
  clavicle.position.set(-0.03, 1.42, 0);
  clavicle.quaternion.setFromEuler(new Euler(0, 0, 1.5));
  const upper = new Object3D();
  upper.position.set(0, 0.17, 0);
  upper.quaternion.setFromEuler(new Euler(0.3, 0, 1.4));
  const lower = new Object3D();
  lower.position.set(0, 0.25, 0);
  lower.quaternion.setFromEuler(new Euler(0, 0, -0.6));
  const hand = new Object3D();
  hand.position.set(0, 0.35, 0);
  root.add(clavicle);
  clavicle.add(upper);
  upper.add(lower);
  lower.add(hand);
  root.updateWorldMatrix(true, true);
  return { root, clavicle, upper, lower, hand };
}

function world(object: Object3D): Vector3 {
  return object.getWorldPosition(new Vector3());
}

describe("solveArm", () => {
  it("puts the hand on a target in reach, with the target rotation", () => {
    const arm = makeArm();
    const target = arm.root.localToWorld(new Vector3(0.1, 1.3, -0.45));
    const rotation = new Quaternion().setFromEuler(new Euler(0.4, -1.1, 0.2));
    solveArm(arm, target, rotation, 0.5);
    expect(world(arm.hand).distanceTo(target)).toBeLessThan(1e-5);
    expect(arm.hand.getWorldQuaternion(new Quaternion()).angleTo(rotation)).toBeLessThan(1e-5);
    // The bone lengths do not change.
    expect(world(arm.lower).distanceTo(world(arm.upper))).toBeCloseTo(0.25, 6);
    expect(world(arm.hand).distanceTo(world(arm.lower))).toBeCloseTo(0.35, 6);
  });

  it("keeps the elbow on the side where the clip has it", () => {
    const arm = makeArm();
    const shoulder = world(arm.upper);
    const target = arm.root.localToWorld(new Vector3(0.05, 1.35, -0.4));
    const axis = target.clone().sub(shoulder).normalize();
    const sideOf = () => {
      const out = world(arm.lower).sub(shoulder);
      return out.addScaledVector(axis, -out.dot(axis)).normalize();
    };
    const before = sideOf();
    solveArm(arm, target, new Quaternion(), 0);
    expect(sideOf().dot(before)).toBeGreaterThan(0.999);
  });

  it("points a straight arm at a target out of reach", () => {
    const arm = makeArm();
    const shoulder = world(arm.upper);
    const target = shoulder.clone().add(new Vector3(0.3, -0.2, -2));
    solveArm(arm, target, new Quaternion(), 0);
    const reach = world(arm.hand).sub(shoulder);
    expect(reach.length()).toBeCloseTo(0.6, 3);
    expect(reach.normalize().dot(target.clone().sub(shoulder).normalize())).toBeGreaterThan(0.9999);
  });

  it("turns the clavicle only as far as the reach needs", () => {
    const reach = { arm: 0.95, clavicle: 0.5 };
    const near = makeArm();
    const clavicleTurn = near.clavicle.quaternion.clone();
    solveArm(near, near.root.localToWorld(new Vector3(0.1, 1.3, -0.45)), new Quaternion(), 0, reach);
    expect(near.clavicle.quaternion.angleTo(clavicleTurn)).toBe(0);

    const far = makeArm();
    const shoulder = world(far.upper);
    // A target 0.62 m from the shoulder: more than the arm (0.6 m).
    const target = shoulder.clone().add(new Vector3(0.25, -0.05, -0.565).normalize().multiplyScalar(0.62));
    solveArm(far, target, new Quaternion(), 0, reach);
    expect(world(far.hand).distanceTo(target)).toBeLessThan(1e-4);
    expect(world(far.upper).distanceTo(target)).toBeCloseTo(0.6 * reach.arm, 3);
  });

  it("moves part of the wrist roll into the forearm", () => {
    const rolls = [0, 0.5, 1].map((share) => {
      const arm = makeArm();
      const target = arm.root.localToWorld(new Vector3(0.1, 1.3, -0.45));
      // A hand frame with a large roll around the forearm.
      solveArm(arm, target, new Quaternion(), 0);
      const rolled = arm.lower
        .getWorldQuaternion(new Quaternion())
        .multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 1.2));
      const fresh = makeArm();
      solveArm(fresh, target, rolled, share);
      return twistAngle(fresh.lower.getWorldQuaternion(new Quaternion()), fresh.hand.getWorldQuaternion(new Quaternion()));
    });
    expect(rolls[0]).toBeCloseTo(1.2, 3);
    expect(rolls[1]).toBeCloseTo(0.6, 3);
    expect(rolls[2]).toBeCloseTo(0, 3);
  });
});
