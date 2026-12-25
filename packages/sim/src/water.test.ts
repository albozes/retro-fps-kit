import { describe, expect, it } from "vitest";
import { getCharacter } from "./catalog.ts";
import botData from "@game/data/bots.json" with { type: "json" };
import movement from "@game/data/movement.json" with { type: "json" };
import { TICK_RATE } from "./fixedClock.ts";
import { checkLevel } from "./level.ts";
import type { Level, LevelEnemy } from "./level.ts";
import { stepPlayer } from "./player.ts";
import type { PlayerInput, PlayerState } from "./player.ts";
import { createSimulation } from "./simulation.ts";
import type { Simulation } from "./simulation.ts";
import { flatLevel, makeInput, playerOf } from "./testHelpers.ts";

const HUMAN = 1;
const BOT = 100;
const speed = getCharacter("player").moveSpeed;

/** The flat floor, with shallow water over all of it. */
const pool: Level = { ...flatLevel, id: "pool", water: [{ name: "WATER_1", min: [-50, -0.5, -50], max: [50, 0.3, 50] }] };

function run(simulation: Simulation, seconds: number, input: Partial<PlayerInput>): void {
  for (let i = 0; i < seconds * TICK_RATE; i += 1) {
    simulation.queueInput(HUMAN, makeInput(input));
    simulation.step();
  }
}

function match(level: Level): Simulation {
  const simulation = createSimulation(level);
  simulation.addPlayer(HUMAN);
  return simulation;
}

/** The flat speed after one second of movement. */
function speedIn(level: Level, input: Partial<PlayerInput>): number {
  const simulation = match(level);
  run(simulation, 1, input);
  const player = playerOf(simulation, HUMAN);
  return Math.hypot(player.vx, player.vz);
}

describe("water in the level file", () => {
  it("accepts water boxes and stops a bad box", () => {
    expect(checkLevel(pool).water).toHaveLength(1);
    expect(() => checkLevel({ ...flatLevel, water: {} })).toThrow(/water is not a list/);
    expect(() => checkLevel({ ...flatLevel, water: [{ name: "WATER_1", min: [0, 0], max: [1, 1, 1] }] })).toThrow(
      /water box 0 has a bad form/,
    );
    expect(() => checkLevel({ ...flatLevel, water: [{ name: "WATER_1", min: [2, 0, 0], max: [1, 1, 1] }] })).toThrow(
      /minimum above its maximum/,
    );
  });
});

describe("speed in water", () => {
  it("slows walk and run by the water factor", () => {
    const factor = movement.water.speedMultiplier;
    expect(speedIn(flatLevel, { moveForward: 1 })).toBeCloseTo(speed, 6);
    expect(speedIn(pool, { moveForward: 1 })).toBeCloseTo(speed * factor, 6);
    expect(speedIn(flatLevel, { moveForward: 1, run: true })).toBeCloseTo(speed * movement.run.speedMultiplier, 6);
    expect(speedIn(pool, { moveForward: 1, run: true })).toBeCloseTo(speed * movement.run.speedMultiplier * factor, 6);
  });

  it("keeps the crouch speed in water: no stacking below crouch speed", () => {
    expect(movement.crouch.speedMultiplier).toBeLessThan(movement.water.speedMultiplier);
    const crouched = speed * movement.crouch.speedMultiplier;
    expect(speedIn(flatLevel, { moveForward: 1, crouch: true })).toBeCloseTo(crouched, 6);
    expect(speedIn(pool, { moveForward: 1, crouch: true })).toBeCloseTo(crouched, 6);
  });

  it("does not slow a body in the air over water", () => {
    // Water deep below the feet: the feet are not in the box.
    const deep: Level = { ...flatLevel, water: [{ name: "WATER_1", min: [-50, -0.5, -50], max: [50, -0.1, 50] }] };
    expect(speedIn(deep, { moveForward: 1 })).toBeCloseTo(speed, 6);
  });

  it("gives the client prediction the same positions as the server, into and out of the water", () => {
    // The human spawns at z = 5 and walks to -z. The water is between z = 2 and z = -3.
    const strip: Level = { ...flatLevel, water: [{ name: "WATER_1", min: [-5, -0.5, -3], max: [5, 0.3, 2] }] };
    const simulation = match(strip);
    const predicted: PlayerState = { ...playerOf(simulation, HUMAN) };
    let wet = 0;
    for (let i = 0; i < 3 * TICK_RATE; i += 1) {
      const input = makeInput({ moveForward: 1, run: i % 40 < 20, crouch: i % 70 > 55 });
      simulation.queueInput(HUMAN, input);
      simulation.step();
      stepPlayer(predicted, input, strip);
      const server = playerOf(simulation, HUMAN);
      expect([predicted.x, predicted.y, predicted.z, predicted.vx, predicted.vz]).toEqual([
        server.x,
        server.y,
        server.z,
        server.vx,
        server.vz,
      ]);
      if (server.z < 2 && server.z > -3) wet += 1;
    }
    // The walk went into the water and out again.
    expect(wet).toBeGreaterThan(10);
    expect(playerOf(simulation, HUMAN).z).toBeLessThan(-3);
  });
});

describe("splash noise", () => {
  /** A guard at `meters` from the human spawn (z = 5). It looks to -z, away from the human, so it cannot see it. */
  function guardAt(meters: number): LevelEnemy {
    return { name: "SPAWN_ENEMY_1", position: [0, 0, 5 - meters], yaw: 0, character: "opponent" };
  }

  function modeAfterWalk(level: Level, meters: number, input: Partial<PlayerInput>): string | undefined {
    const simulation = match(level);
    simulation.addBot(BOT, guardAt(meters));
    // The human walks to the side, so the distance to the guard stays near `meters`.
    run(simulation, 0.5, { moveRight: 1, ...input });
    return simulation.botMode(BOT);
  }

  it("has its radius in bots.json", () => {
    expect(botData.senses.hearWaterMeters).toBe(10);
  });

  it("a guard hears a walk in water at 8 m and turns to look", () => {
    expect(modeAfterWalk(pool, 8, {})).toBe("suspicious");
    expect(modeAfterWalk(pool, 8, { run: true, moveForward: 0.5 })).not.toBe("guard");
  });

  it("a guard does not hear a walk in water at 12 m", () => {
    expect(modeAfterWalk(pool, 12, {})).toBe("guard");
  });

  it("a guard does not hear a crouched walk in water, or a walk out of water", () => {
    expect(modeAfterWalk(pool, 8, { crouch: true })).toBe("guard");
    expect(modeAfterWalk(flatLevel, 8, {})).toBe("guard");
  });

  it("a guard does not hear a human who stands still in water", () => {
    expect(modeAfterWalk(pool, 8, { moveRight: 0 })).toBe("guard");
  });
});
