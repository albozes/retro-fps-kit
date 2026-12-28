import { Quaternion, Vector3 } from "three";
import { expect, test } from "vitest";
import data from "../data/vr.json" with { type: "json" };
import { elbowWay } from "./realArm.ts";

test("the forearm never comes near the eye, wherever a hand can be", () => {
  const eye = new Vector3(0, 1.6, 0);
  let nearest = Infinity;
  for (const side of [1, -1] as const) for (let x = -0.3; x <= 0.5; x += 0.1) for (let y = 0.9; y <= 1.6; y += 0.1) for (let z = -0.6; z <= -0.2; z += 0.1) {
    const wrist = new Vector3(side * x, y, z);
    const way = elbowWay(wrist, eye, new Quaternion(), side);
    for (let part = 0; part <= 1; part += 0.1) nearest = Math.min(nearest, wrist.clone().addScaledVector(way, part * data.arm.forearm).distanceTo(eye));
  }
  expect(nearest).toBeGreaterThan(0.17);
});
