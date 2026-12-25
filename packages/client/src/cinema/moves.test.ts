import type { PlayerState } from "@kit/sim";
import { Group, Vector3 } from "three";
import { describe, expect, test } from "vitest";
import { MovingParts, movePose, riderState } from "./moves.ts";
import type { PartMove } from "./moves.ts";

/** A car that drives in, with a rider who jumps out. */
const move = {parts: ["car_body", "car_trim"], origin: [37.5, 0, 100.2], keys: [{t: 0, at: [55, 0, 101.6], yaw: 90}, {t: 1.05, at: [44.2, 0, 102.2], yaw: 94, roll: 0}, {t: 1.4, at: [40.3, 0, 102], yaw: 66, roll: -5}, {t: 1.72, at: [38.1, 0, 101.2], yaw: 14, roll: -6}, {t: 1.98, at: [37.5, 0, 100.6], yaw: -10, roll: 3}, {t: 2.2, at: [37.5, 0, 100.5], yaw: -8, roll: 0}], light: {at: [0.33, 0.92, -1.5], power: 350, glow: 0.75}, rider: {id: "hero", seat: [-0.2, 0.45, 0.1], out: 2.08, land: 2.6, hop: 0.32, drive: {hips: [-0.2, 0.98, 0.05], feet: [-0.12, 0.78, -0.56], wheel: {at: [-0.19, 1.2, -0.31], radius: 0.17}}}} as unknown as PartMove;
const own = { id: 1, x: 35.6, y: 0, z: 100.4, yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0, crouch: 0, onGround: true } as PlayerState;
const rider = move.rider!;

describe("moving parts of a film", () => {
  test("the curve goes through each key and rests at the end", () => {
    for (const { t, at, yaw } of move.keys) {
      const pose = movePose(move.keys, t);
      at.forEach((value, i) => expect(pose.at[i]).toBeCloseTo(value, 6));
      expect(pose.yaw).toBeCloseTo((yaw * Math.PI) / 180, 6);
    }
    expect(movePose(move.keys, 99)).toEqual(movePose(move.keys, move.keys.at(-1)!.t));
  });

  test("the rider sits in the car, jumps out without a gap and lands at the place of the actor", () => {
    const seated = riderState(move, rider.out - 0.001, own);
    const start = riderState(move, rider.out, own);
    expect(seated).toMatchObject({ crouch: 1, onGround: true });
    expect(start.onGround).toBe(false);
    expect(Math.hypot(start.x - seated.x, start.y - seated.y, start.z - seated.z)).toBeLessThan(0.05);
    const end = riderState(move, rider.land - 1e-6, own);
    expect(Math.hypot(end.x - own.x, end.y - own.y, end.z - own.z)).toBeLessThan(0.001);
    expect(riderState(move, rider.land, own)).toBe(own);
  });

  test("turns parts that do not look along -z in the model", () => {
    const root = new Group();
    const car = new Group();
    car.name = "car";
    // In the model the car stands at x 10 and looks along -x. Its nose is 2 m in front of the origin.
    const nose = new Group();
    nose.position.set(8, 0, 5);
    car.add(nose);
    root.add(car);
    const parts = new MovingParts([{ parts: ["car"], origin: [10, 0, 5], facing: 90, keys: [{ t: 0, at: [1, 0, 1], yaw: 0 }, { t: 1, at: [1, 0, 1], yaw: 0 }] }]);
    parts.take(root);
    parts.update(0);
    const { x, z } = nose.getWorldPosition(new Vector3());
    expect(x).toBeCloseTo(1);
    expect(z).toBeCloseTo(-1);
  });
});
