// Players run into each other and never through each other (`keepOffPlayers` in movement.ts).
import { describe, expect, it } from "vitest";
import movement from "@game/data/movement.json" with { type: "json" };
import type { PlayerInput } from "./player.ts";
import { createSimulation } from "./simulation.ts";
import type { Simulation } from "./simulation.ts";
import { flatLevel, makeInput, playerOf } from "./testHelpers.ts";

const { meters } = movement.players;
const NEAR = 1e-3;

function two(level = flatLevel): Simulation {
  const simulation = createSimulation(level);
  simulation.addPlayer(1);
  simulation.addPlayer(2);
  return simulation;
}

/** Runs both players and gives the smallest distance on the floor at the same height. */
function drive(simulation: Simulation, seconds: number, one: Partial<PlayerInput>, other: Partial<PlayerInput> = {}): number {
  let nearest = Infinity;
  for (let tick = 0; tick < seconds * 60; tick += 1) {
    simulation.queueInput(1, makeInput(one));
    simulation.queueInput(2, makeInput(other));
    simulation.step();
    const [a, b] = [playerOf(simulation, 1), playerOf(simulation, 2)];
    if (Math.abs(a.y - b.y) < 1) nearest = Math.min(nearest, Math.hypot(a.x - b.x, a.z - b.z));
  }
  return nearest;
}

describe("players are solid", () => {
  it("stops a runner at a player who stands, and does not move that player", () => {
    const simulation = two();
    Object.assign(playerOf(simulation, 1), { x: 0, z: 5 });
    Object.assign(playerOf(simulation, 2), { x: 0, z: 0 });
    expect(drive(simulation, 2, { moveForward: 1, run: true })).toBeGreaterThan(meters - NEAR);
    expect(playerOf(simulation, 1).z).toBeCloseTo(meters, 1);
    expect(Math.hypot(playerOf(simulation, 2).x, playerOf(simulation, 2).z)).toBeLessThan(NEAR);
  });

  it("stops two players who run at each other", () => {
    const simulation = two();
    Object.assign(playerOf(simulation, 1), { x: 0, z: 4 });
    Object.assign(playerOf(simulation, 2), { x: 0, z: -4 });
    expect(drive(simulation, 2, { moveForward: 1, run: true }, { moveForward: 1, run: true, yaw: Math.PI })).toBeGreaterThan(meters - NEAR);
    expect(playerOf(simulation, 1).z).toBeGreaterThan(playerOf(simulation, 2).z);
  });

  it("slides past the shoulder of a player", () => {
    const simulation = two();
    Object.assign(playerOf(simulation, 1), { x: 0.4, z: 5 });
    Object.assign(playerOf(simulation, 2), { x: 0, z: 0 });
    expect(drive(simulation, 2, { moveForward: 1 })).toBeGreaterThan(meters - NEAR);
    expect(playerOf(simulation, 1).z).toBeLessThan(-2);
  });

  it("does not go through a player with a jump, and nobody stays on a head", () => {
    const simulation = two();
    Object.assign(playerOf(simulation, 1), { x: 0, z: 0, y: 3 });
    Object.assign(playerOf(simulation, 2), { x: 0, z: 0 });
    drive(simulation, 2, {});
    const [a, b] = [playerOf(simulation, 1), playerOf(simulation, 2)];
    expect(a.onGround).toBe(true);
    expect(a.y).toBeLessThan(0.1);
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(meters * 0.95);
    // A jump against a player ends in front of the player or beside, never inside.
    Object.assign(a, { x: 0, z: 2, y: 0 });
    Object.assign(b, { x: 0, z: 0, y: 0 });
    for (let tick = 0; tick < 180; tick += 1) {
      simulation.queueInput(1, makeInput({ moveForward: 1, run: true, jump: tick % 30 === 0 }));
      simulation.step();
      if (Math.abs(a.y - b.y) < 1) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(meters * 0.9);
    }
  });

  it("lets two players who start inside each other go apart", () => {
    const simulation = two();
    for (const id of [1, 2]) Object.assign(playerOf(simulation, id), { x: 0, z: 0 });
    drive(simulation, 1, { moveForward: 1 });
    expect(playerOf(simulation, 1).z).toBeLessThan(-2);
  });
});
