import { describe, expect, it } from "vitest";
import { frameTimes, speedAt } from "./shot.ts";
import type { Shot } from "./shot.ts";

const base = { from: 1, to: 4, camera: { type: "eyes", of: "hero" } } as Shot;

describe("the timing of a shot", () => {
  it("gives one frame for each step of real time", () => {
    const times = frameTimes(base, 60);
    expect(times).toHaveLength(180);
    expect(times[0]).toBe(1);
    expect(times[60]).toBeCloseTo(2, 6);
  });

  it("gives more frames in slow motion, with the same length at each frame rate", () => {
    const slow: Shot = { ...base, speed: [[1.5, 1], [2, 0.25], [3, 0.25], [3.5, 1]] };
    const lengths = [12, 30, 60].map((fps) => frameTimes(slow, fps).length / fps);
    expect(lengths[2]).toBeGreaterThan(6);
    for (const length of lengths) expect(Math.abs(length - lengths[2]!)).toBeLessThan(0.1);
    expect(speedAt(slow, 2.5)).toBe(0.25);
    expect(speedAt(slow, 0)).toBe(1);
  });

  it("never goes back in time and never ends when the action stops", () => {
    const times = frameTimes({ ...base, to: 1.2, speed: 0 }, 30);
    expect(times.every((time, i) => i === 0 || time > times[i - 1]!)).toBe(true);
    expect(times.length).toBeLessThan(400);
  });

  it("holds the last moment", () => {
    const times = frameTimes({ ...base, hold: 0.5 }, 60);
    expect(times).toHaveLength(210);
    expect(times.at(-1)).toBe(4);
  });

  it("refuses a shot without a length", () => {
    expect(() => frameTimes({ ...base, to: 1 }, 60)).toThrow("must end after its start");
  });
});
