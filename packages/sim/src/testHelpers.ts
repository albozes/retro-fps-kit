import type { Level } from "./level.ts";
import type { PlayerInput } from "./player.ts";
import type { Simulation } from "./simulation.ts";

/** A flat floor with two spawn points that face each other at a distance of 10 m. */
export const flatLevel: Level = {
  id: "flat",
  boxes: [{ kind: "floor", min: [-50, -1, -50], max: [50, 0, 50] }],
  spawns: [
    { position: [0, 0, 5], yaw: 0 },
    { position: [0, 0, -5], yaw: Math.PI },
  ],
};

/** The flat level with a stair in front of the first spawn point: 18 steps of 0.25 m, and a floor 4.5 m high at their end. */
export const stairLevel: Level = {
  ...flatLevel,
  id: "stairs",
  boxes: [
    ...flatLevel.boxes,
    ...Array.from({ length: 18 }, (_, i) => ({ kind: "wall" as const, min: [-3, 0, 2.6 - i * 0.4] as const, max: [3, (i + 1) * 0.25, 3 - i * 0.4] as const })),
    { kind: "wall", min: [-3, 0, -16], max: [3, 4.5, -4.2] },
  ],
};

let sequence = 0;

export function makeInput(changes: Partial<PlayerInput> = {}): PlayerInput {
  sequence += 1;
  return {
    sequence,
    moveRight: 0,
    moveForward: 0,
    yaw: 0,
    pitch: 0,
    jump: false,
    fire: false,
    reload: false,
    run: false,
    crouch: false,
    viewTick: Number.MAX_SAFE_INTEGER,
    ...changes,
  };
}

export function playerOf(simulation: Simulation, id: number) {
  const player = simulation.players().find((entry) => entry.id === id);
  if (!player) throw new Error(`The player ${id} is not in the match.`);
  return player;
}
