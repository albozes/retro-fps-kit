import { Quaternion, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { directionFrom } from "@kit/sim";
import { Rig, anglesOf } from "./rig.ts";
import type { Place } from "./rig.ts";

const place = (x: number, y: number, z: number, yaw = 0): Place => ({ position: new Vector3(x, y, z), turn: new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), yaw) });
const inWorld = (rig: Rig, at: Place) => at.position.clone().applyMatrix4(rig.matrix);

describe("Rig", () => {
  it("gives angles that the sim turns into the same direction", () => {
    const turn = new Quaternion(0.1, 0.4, -0.2, 0.8).normalize();
    const { yaw, pitch } = anglesOf(turn);
    const forward = new Vector3(0, 0, -1).applyQuaternion(turn);
    directionFrom(yaw, pitch).forEach((value, axis) => expect(value).toBeCloseTo(forward.getComponent(axis), 6));
  });

  it("puts the head at the eye and turns the player around the head", () => {
    const rig = new Rig(0.45);
    rig.start(place(2, 1.5, 3, 0.5), -1);
    const eye = new Vector3(10, 1.6, 20);
    const leaning = place(2.2, 1.5, 3.1, 0.5);
    rig.place(eye);
    expect(inWorld(rig, place(2, 1.5, 3)).distanceTo(eye)).toBeCloseTo(0, 6);
    expect(anglesOf(rig.turned(leaning.turn)).yaw).toBeCloseTo(-1, 6);
    const before = inWorld(rig, leaning);
    rig.turn(Math.PI / 6, leaning);
    rig.place(eye);
    expect(inWorld(rig, leaning).distanceTo(before)).toBeCloseTo(0, 6);
    expect(anglesOf(rig.turned(leaning.turn)).yaw).toBeCloseTo(-1 + Math.PI / 6, 6);
  });

  it("stops the head at the leash", () => {
    const rig = new Rig(0.45);
    rig.start(place(0, 1.6, 0), 0);
    const far = place(2, 1.6, 0);
    rig.hold(far);
    expect(rig.fromEye(far.position).length()).toBeCloseTo(0.45, 6);
  });
});
