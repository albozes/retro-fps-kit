import { beforeEach, describe, expect, it } from "vitest";
import { getCharacter } from "./catalog.ts";
import movement from "@game/data/movement.json" with { type: "json" };
import { TICK_RATE } from "./fixedClock.ts";
import { raycastTargets } from "./hitTest.ts";
import type { Level } from "./level.ts";
import { bodyHeight } from "./movement.ts";
import { eyePosition } from "./player.ts";
import type { PlayerInput } from "./player.ts";
import { createSimulation } from "./simulation.ts";
import type { Simulation } from "./simulation.ts";
import { flatLevel, makeInput, playerOf } from "./testHelpers.ts";

const speed = getCharacter("player").moveSpeed;

function run(simulation: Simulation, ticks: number, input: Partial<PlayerInput>): void {
  for (let i = 0; i < ticks; i += 1) {
    simulation.queueInput(1, makeInput(input));
    simulation.step();
  }
}

const flatSpeed = (simulation: Simulation) => Math.hypot(playerOf(simulation, 1).vx, playerOf(simulation, 1).vz);

let simulation: Simulation;
beforeEach(() => {
  simulation = createSimulation(flatLevel);
  simulation.addPlayer(1);
});

describe("run", () => {
  it("is faster forward", () => {
    run(simulation, TICK_RATE, { moveForward: 1, run: true });
    expect(flatSpeed(simulation)).toBeCloseTo(speed * movement.run.speedMultiplier, 5);
  });

  it("does not work backward or sideways", () => {
    run(simulation, TICK_RATE, { moveForward: -1, run: true });
    expect(flatSpeed(simulation)).toBeCloseTo(speed, 5);
    run(simulation, TICK_RATE, { moveRight: 1, run: true });
    expect(flatSpeed(simulation)).toBeCloseTo(speed, 5);
  });
});

describe("crouch", () => {
  it("lowers the eye and the speed, and stands up again", () => {
    run(simulation, TICK_RATE, { moveForward: 1, crouch: true, run: true });
    const player = playerOf(simulation, 1);
    expect(player.crouch).toBe(1);
    expect(eyePosition(player)[1]).toBeCloseTo(movement.crouch.eyeHeight, 3);
    expect(flatSpeed(simulation)).toBeCloseTo(speed * movement.crouch.speedMultiplier, 5);
    run(simulation, TICK_RATE, {});
    expect(playerOf(simulation, 1).crouch).toBe(0);
    expect(eyePosition(playerOf(simulation, 1))[1]).toBeCloseTo(movement.eyeHeight, 3);
  });

  it("takes the time in the data", () => {
    run(simulation, Math.round((movement.crouch.seconds * TICK_RATE) / 2), { crouch: true });
    const half = playerOf(simulation, 1).crouch;
    expect(half).toBeGreaterThan(0.3);
    expect(half).toBeLessThan(0.7);
  });

  it("goes under a low roof and stays down under it", () => {
    // A roof 1.5 m above the floor, from z = -1 to z = -6. A standing player (1.8 m) does not fit.
    const roofed: Level = {
      ...flatLevel,
      boxes: [...flatLevel.boxes, { kind: "wall", min: [-5, 1.5, -6], max: [5, 3, -1] }],
    };
    simulation = createSimulation(roofed);
    simulation.addPlayer(1);
    // The spawn is at z = 5. The player walks forward (-z) for 2.5 s.
    run(simulation, TICK_RATE / 2, { crouch: true });
    run(simulation, TICK_RATE * 2.5, { crouch: true, moveForward: 1 });
    expect(playerOf(simulation, 1).z).toBeLessThan(-1.5);
    // After the release, the player rises only until the head touches the roof.
    run(simulation, TICK_RATE / 2, {});
    const crouch = playerOf(simulation, 1).crouch;
    expect(crouch).toBeGreaterThan(0.3);
    expect(bodyHeight(crouch)).toBeLessThan(1.5);
    expect(bodyHeight(crouch)).toBeGreaterThan(1.4);

    // A standing player stops at the roof.
    simulation = createSimulation(roofed);
    simulation.addPlayer(1);
    run(simulation, TICK_RATE * 2, { moveForward: 1 });
    expect(playerOf(simulation, 1).z).toBeGreaterThan(-1);
  });

  it("moves the head down, so a shot at the standing head misses", () => {
    const head = getCharacter("player").hitZones.find((shape) => shape.zone === "head")!;
    const origin = [0, head.from[1] + 0.05, 10] as const;
    const target = { id: 2, character: "player", x: 0, y: 0, z: 0, yaw: 0 };
    expect(raycastTargets([target], origin, [0, 0, -1], 50)?.zone).toBe("head");
    expect(raycastTargets([{ ...target, crouch: 1 }], origin, [0, 0, -1], 50)).toBeUndefined();
    const low = [0, head.from[1] * movement.crouch.hitZoneScale + 0.05, 10] as const;
    expect(raycastTargets([{ ...target, crouch: 1 }], low, [0, 0, -1], 50)?.zone).toBe("head");
  });
});
