import { describe, expect, it } from "vitest";
import { boxBounds, checkLevel, raycastLevel, toBoxFrame } from "./level.ts";
import type { Level, LevelBox } from "./level.ts";
import { hasRoom, moveBody } from "./movement.ts";
import type { Body } from "./movement.ts";
import { buildNavGrid } from "./navGrid.ts";
import { createSimulation } from "./simulation.ts";
import { flatLevel, makeInput, playerOf } from "./testHelpers.ts";
import movement from "@game/data/movement.json" with { type: "json" };

const SECONDS = 1 / 60;
const body = (changes: Partial<Body> = {}): Body => ({ x: 0, y: 1e-5, z: 0, vx: 0, vy: 0, vz: 0, onGround: true, ...changes });
const withBoxes = (...boxes: LevelBox[]): Level => ({ ...flatLevel, boxes: [...flatLevel.boxes, ...boxes] });
/** A wall of 10 m along x, 0.5 m thick, around (0, -3), turned by `degrees`. */
const wall = (degrees: number): LevelBox => ({ kind: "wall", min: [-5, 0, -3.25], max: [5, 3, -2.75], yaw: (degrees * Math.PI) / 180 });

function gap(box: LevelBox, { x, z }: Body): number {
  const local = toBoxFrame(box, x, z);
  return Math.hypot(Math.max(0, Math.abs(local.x) - local.halfX), Math.max(0, Math.abs(local.z) - local.halfZ));
}

describe("turned boxes", () => {
  it("turn counterclockwise from above: the east end of a wall goes north", () => {
    const local = toBoxFrame(wall(90), 0, -7);
    expect(local.x).toBeCloseTo(4);
    expect(local.z).toBeCloseTo(0);
    expect(boxBounds(wall(90)).map((n) => Math.round(n * 100) / 100)).toEqual([-0.25, -8, 0.25, 2]);
  });

  it("stop a ray at the turned face", () => {
    // The face of a wall at 45 degrees is half its thickness times the root of 2 in front of its middle.
    expect(raycastLevel(withBoxes(wall(45)), [0, 1, 0], [0, 0, -1], 20)).toBeCloseTo(3 - 0.25 * Math.SQRT2);
    expect(raycastLevel(withBoxes(wall(45)), [2, 1, 0], [0, 0, -1], 20)).toBeCloseTo(3 + 2 - 0.25 * Math.SQRT2);
  });

  it("let a body slide along at the speed of its part along the wall, and never let it in", () => {
    for (const degrees of [-60, -30, -8, 8, 20, 45, 60]) {
      const box = wall(degrees);
      const level = withBoxes(box);
      const start = body({ z: 0 });
      // Walk north into the wall with a constant wish of 6 m/s, as the player does.
      let touched: Body | undefined;
      for (let tick = 0; tick < 60; tick += 1) {
        start.vx = 0;
        start.vz = -6;
        const before = { ...start };
        moveBody(start, level, SECONDS);
        if (gap(box, start) < movement.halfWidth - 1e-6) throw new Error(`The body is in the wall at ${degrees} degrees.`);
        if (gap(box, before) < movement.halfWidth + 1e-3 && !touched) {
          touched = before;
          const moved = Math.hypot(start.x - before.x, start.z - before.z) / SECONDS;
          expect(moved).toBeCloseTo(6 * Math.abs(Math.sin((degrees * Math.PI) / 180)), 1);
        }
      }
      expect(touched, `${degrees} degrees`).toBeDefined();
    }
  });

  it("hold a body in the corner between a turned wall and a straight wall", () => {
    const boxes: LevelBox[] = [wall(30), { kind: "wall", min: [1, 0, -10], max: [1.5, 3, 10] }];
    const level = withBoxes(...boxes);
    const walker = body();
    for (let tick = 0; tick < 240; tick += 1) {
      walker.vx = 5;
      walker.vz = -5;
      const before = { ...walker };
      moveBody(walker, level, SECONDS);
      expect(Math.hypot(walker.x - before.x, walker.z - before.z)).toBeLessThan(0.2);
      expect(hasRoom(walker, level, 0)).toBe(true);
    }
    // The way out stays open.
    for (let tick = 0; tick < 60; tick += 1) {
      walker.vx = 0;
      walker.vz = 5;
      moveBody(walker, level, SECONDS);
    }
    expect(walker.z).toBeGreaterThan(0);
  });

  it("carry a body up a low step", () => {
    const step: LevelBox = { ...wall(25), max: [5, movement.stepHeight - 0.01, -2.75] };
    const walker = body();
    for (let tick = 0; tick < 60 && walker.y < 0.05; tick += 1) {
      walker.vz = -5;
      walker.vy = -1;
      moveBody(walker, withBoxes(step), SECONDS);
    }
    expect(walker.y).toBeCloseTo(step.max[1], 2);
  });

  it("block the walk grid, and bots walk around them", () => {
    const nav = buildNavGrid(withBoxes(wall(30)));
    const from = nav.nodeAt(0, 0, 0);
    const to = nav.nodeAt(0, 0, -6);
    expect(nav.canWalkStraight(from, to)).toBe(false);
    const path = nav.findPath(from, to, 100_000)!;
    for (const node of path) {
      const { x, z } = nav.position(node);
      expect(gap(wall(30), body({ x, z }))).toBeGreaterThanOrEqual(movement.halfWidth - 1e-6);
    }
  });

  it("need a number as the turn", () => {
    expect(() => checkLevel({ ...flatLevel, boxes: [{ ...wall(0), yaw: "left" }] })).toThrow("bad yaw");
  });
});

describe("deep water", () => {
  it("kills a player who sinks, tells it one time, and the player comes back", () => {
    const level: Level = { ...flatLevel, boxes: [{ kind: "floor", min: [-2, -1, 3], max: [2, 0, 7] }], spawns: [flatLevel.spawns[0]!], deepWater: -0.6 };
    const simulation = createSimulation(level);
    simulation.addPlayer(1);
    const seen: string[] = [];
    let lowest = 0;
    for (let tick = 0; tick < 300; tick += 1) {
      simulation.queueInput(1, makeInput({ moveForward: seen.includes("drown") ? 0 : 1 }));
      seen.push(...simulation.step().map((event) => event.type));
      lowest = Math.min(lowest, playerOf(simulation, 1).y);
    }
    expect(seen.filter((type) => type === "drown")).toHaveLength(1);
    expect(lowest).toBeGreaterThan(-3);
    expect(playerOf(simulation, 1).alive).toBe(true);
    expect(playerOf(simulation, 1).y).toBeCloseTo(0, 2);
  });
});
