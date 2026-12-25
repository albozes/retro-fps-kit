import { describe, expect, it } from "vitest";
import { directionFrom } from "@kit/sim";
import { createCleanupWatch, guardCount, mapPlace } from "./guardFinderRules.ts";

describe("mini-map", () => {
  const own = { x: 10, z: -4 };

  it("puts a point ahead at the top and a point on the right at the right, for each view direction", () => {
    for (const yaw of [0, 1, 2.5, -2, Math.PI]) {
      const [fx, , fz] = directionFrom(yaw, 0);
      const ahead = mapPlace(own, yaw, { x: own.x + fx * 5, z: own.z + fz * 5 }, 20);
      expect(ahead.x).toBeCloseTo(0);
      expect(ahead.y).toBeCloseTo(-0.25);
      // Right of forward (fx, fz) is (-fz, fx).
      const right = mapPlace(own, yaw, { x: own.x - fz * 5, z: own.z + fx * 5 }, 20);
      expect(right.x).toBeCloseTo(0.25);
      expect(right.y).toBeCloseTo(0);
    }
  });

  it("keeps a far point at the border, in the same direction", () => {
    const far = mapPlace(own, 0, { x: own.x + 80, z: own.z - 40 }, 20);
    expect(far).toEqual({ x: 1, y: -0.5, outside: true });
  });
});

describe("clean-up messages", () => {
  it("come at the start, for each new hunter and at the end", () => {
    const watch = createCleanupWatch();
    expect(watch(undefined, 9)).toBeUndefined();
    expect(watch({ hunting: 0 }, 4)).toBe(guardCount(4));
    expect(watch({ hunting: 0 }, 4)).toBeUndefined();
    const hunt = watch({ hunting: 1 }, 4);
    expect(hunt).toBeDefined();
    expect(watch({ hunting: 1 }, 4)).toBeUndefined();
    expect(watch({ hunting: 2 }, 4)).toBe(hunt);
    expect(watch({ hunting: 0 }, 2)).toBeUndefined();
    const last = watch({ hunting: 1 }, 1);
    expect(last).toBeDefined();
    expect(last).not.toBe(hunt);
    expect(watch({ hunting: 0 }, 0)).toBeDefined();
    expect(watch({ hunting: 0 }, 0)).toBeUndefined();
    // A new mission.
    expect(watch(undefined, 14)).toBeUndefined();
    expect(watch({ hunting: 0 }, 1)).toBe(guardCount(1));
  });
});
