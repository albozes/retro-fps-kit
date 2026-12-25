import { describe, expect, it } from "vitest";
import { buildNavGrid } from "./navGrid.ts";
import { flatLevel } from "./testHelpers.ts";
import type { Level } from "./level.ts";

describe("walk grid", () => {
  it("goes around a wall, not through it", () => {
    const walled: Level = {
      ...flatLevel,
      boxes: [...flatLevel.boxes, { kind: "wall", min: [-10, 0, -0.5], max: [10, 3, 0.5] }],
    };
    const nav = buildNavGrid(walled);
    const from = nav.nodeAt(0, 0, 5);
    const to = nav.nodeAt(0, 0, -5);
    expect(nav.canWalkStraight(from, to)).toBe(false);
    const path = nav.findPath(from, to)!;
    expect(path).toBeDefined();
    const widest = Math.max(...path.map((node) => Math.abs(nav.position(node).x)));
    expect(widest).toBeGreaterThan(10);
    // No node lies in the wall or so near that the body touches it.
    for (const node of path) {
      const { x, z } = nav.position(node);
      expect(Math.abs(x) > 10.3 || Math.abs(z) > 0.8).toBe(true);
    }
  });

  it("walks up a low step and not up a high one", () => {
    const steps: Level = {
      ...flatLevel,
      boxes: [
        ...flatLevel.boxes,
        { kind: "wall", min: [2, 0, -5], max: [4, 0.4, 5] },
        { kind: "wall", min: [-4, 0, -5], max: [-2, 1.2, 5] },
      ],
    };
    const nav = buildNavGrid(steps);
    const start = nav.nodeAt(0, 0, 0);
    expect(nav.links(start)).toBeDefined();
    expect(nav.findPath(start, nav.nodeAt(3, 0.4, 0))).toBeDefined();
    const high = nav.nodeAt(-3, 1.2, 0);
    expect(high).toBeGreaterThanOrEqual(0);
    expect(nav.findPath(start, high)).toBeUndefined();
    // The drop from the high block is a one-way link.
    expect(nav.findPath(high, start)).toBeDefined();
  });
});
