import { describe, expect, it } from "vitest";
import spatial from "../data/spatial.json" with { type: "json" };
import { directionOf } from "./spatial.ts";

// Yaw 0 looks along -z, so +x is on the right.
const listener = { x: 0, z: 0, yaw: 0 };

describe("directionOf", () => {
  it("puts a sound on the side of its source", () => {
    expect(directionOf(listener, { x: 10, z: 0 }).pan).toBeCloseTo(spatial.panWidth);
    expect(directionOf(listener, { x: -10, z: 0 }).pan).toBeCloseTo(-spatial.panWidth);
    expect(directionOf(listener, { x: 0, z: -10 }).pan).toBeCloseTo(0);
  });

  it("follows a turn of the view", () => {
    // A quarter turn to the left puts a source ahead on the right side.
    expect(directionOf({ ...listener, yaw: Math.PI / 2 }, { x: 0, z: -10 }).pan).toBeCloseTo(spatial.panWidth);
  });

  it("makes only a sound behind the listener duller", () => {
    expect(directionOf(listener, { x: 0, z: -10 }).lowpassHz).toBeCloseTo(spatial.frontHz);
    expect(directionOf(listener, { x: 10, z: 0 }).lowpassHz).toBeCloseTo(spatial.frontHz);
    expect(directionOf(listener, { x: 0, z: 10 }).lowpassHz).toBeCloseTo(spatial.behindHz);
  });

  it("keeps a sound at the place of the listener in the middle", () => {
    expect(directionOf(listener, { x: 0, z: 0 })).toEqual({ pan: 0, lowpassHz: spatial.frontHz });
    expect(Math.abs(directionOf(listener, { x: 0.3, z: 0 }).pan)).toBeLessThan(0.2);
  });
});
