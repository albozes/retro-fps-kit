import { describe, expect, it } from "vitest";
import { TICK_RATE } from "./fixedClock.ts";
import { checkLevel, getLevel, hasLevel, levelIds } from "./level.ts";
import { createSimulation } from "./simulation.ts";
import { makeInput, playerOf, stairLevel } from "./testHelpers.ts";

describe("level files", () => {
  it("knows the levels of the game", () => {
    expect(levelIds()).toEqual(["start"]);
    expect(hasLevel("start")).toBe(true);
  });

  it("refuses a bad level file with the level id in the message", () => {
    const good = { id: "x", boxes: [{ kind: "wall", min: [0, 0, 0], max: [1, 1, 1] }], spawns: [{ position: [0, 0, 0], yaw: 0 }] };
    expect(checkLevel(good)).toBe(good);
    expect(() => checkLevel({ ...good, spawns: [] })).toThrow(/"x".*no spawn/);
    expect(() => checkLevel({ ...good, boxes: [{ kind: "wall", min: [2, 0, 0], max: [1, 1, 1] }] })).toThrow(/minimum above/);
    expect(() => checkLevel({ ...good, boxes: [{ kind: "wall", min: [0, 0], max: [1, 1, 1] }] })).toThrow(/bad form/);
  });

  it("gives a clear error for an unknown level", () => {
    expect(() => getLevel("nowhere")).toThrow(/"nowhere" does not exist/);
  });
});

describe("stairs", () => {
  function onStairs() {
    const simulation = createSimulation(stairLevel);
    simulation.addPlayer(1);
    return simulation;
  }

  it("lets a player walk up to the top without a jump, and down again without a fall", () => {
    const simulation = onStairs();
    for (let tick = 0; tick < TICK_RATE * 5 && playerOf(simulation, 1).z > -6; tick += 1) {
      simulation.queueInput(1, makeInput({ moveForward: 1 }));
      simulation.step();
    }
    expect(playerOf(simulation, 1).y).toBeCloseTo(4.5, 2);
    let airTicks = 0;
    for (let tick = 0; tick < TICK_RATE * 5 && playerOf(simulation, 1).y > 0.001; tick += 1) {
      simulation.queueInput(1, makeInput({ moveForward: -1 }));
      simulation.step();
      if (!playerOf(simulation, 1).onGround) airTicks += 1;
    }
    // Before the step down, the player fell from the top and landed only at the bottom.
    expect(playerOf(simulation, 1).y).toBeCloseTo(0, 3);
    expect(airTicks).toBe(0);
  });

  it("does not pull a jumping player down onto a step", () => {
    const simulation = onStairs();
    simulation.queueInput(1, makeInput({ jump: true }));
    simulation.step();
    expect(playerOf(simulation, 1).y).toBeGreaterThan(0.05);
  });
});
