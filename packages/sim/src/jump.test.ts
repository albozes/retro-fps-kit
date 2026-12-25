import { describe, expect, it } from "vitest";
import { secondsToTicks } from "./fixedClock.ts";
import type { Level } from "./level.ts";
import movement from "@game/data/movement.json" with { type: "json" };
import { stepPlayer } from "./player.ts";
import type { PlayerState } from "./player.ts";
import { createSimulation } from "./simulation.ts";
import { flatLevel, makeInput, playerOf } from "./testHelpers.ts";

/** A player that stands on the flat floor. */
function standing(): PlayerState {
  const simulation = createSimulation(flatLevel);
  simulation.addPlayer(1);
  const player = { ...playerOf(simulation, 1) };
  for (let i = 0; i < secondsToTicks(1); i += 1) stepPlayer(player, makeInput(), flatLevel);
  return player;
}

const empty: Level = { ...flatLevel, boxes: [{ kind: "floor", min: [-50, -101, -50], max: [50, -100, 50] }] };
const coyoteTicks = secondsToTicks(movement.jumpForgiveness.coyoteSeconds);

describe("jump forgiveness", () => {
  it("jumps from a press shortly before the landing", () => {
    const player = standing();
    player.y += 0.05;
    player.onGround = false;
    player.coyoteTicks = 0;
    let rose = false;
    for (let i = 0; i < secondsToTicks(0.3); i += 1) {
      stepPlayer(player, makeInput({ jump: i === 0 }), flatLevel);
      rose ||= player.vy > 0;
    }
    expect(rose).toBe(true);
  });

  it("jumps shortly after the feet left the floor, and not later", () => {
    for (const [airTicks, jumps] of [[1, true], [coyoteTicks + 1, false]] as const) {
      const player = standing();
      for (let i = 0; i < airTicks; i += 1) stepPlayer(player, makeInput(), empty);
      stepPlayer(player, makeInput({ jump: true }), empty);
      expect(player.vy > 0).toBe(jumps);
    }
  });

  it("gives no second jump in the air", () => {
    const player = standing();
    stepPlayer(player, makeInput({ jump: true }), flatLevel);
    stepPlayer(player, makeInput(), flatLevel);
    const before = player.vy;
    stepPlayer(player, makeInput({ jump: true }), flatLevel);
    expect(player.vy).toBeLessThan(before);
  });
});
