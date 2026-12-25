import { describe, expect, it } from "vitest";
import { secondsToTicks } from "./fixedClock.ts";
import type { Level, LevelEnemy } from "./level.ts";
import type { PlayerInput } from "./player.ts";
import { createSimulation } from "./simulation.ts";
import { flatLevel, makeInput } from "./testHelpers.ts";

const HUMAN = 1;
const BOT = 2;

/** A wall between the human (z = 5) and a guard on the other side. */
const walled: Level = { ...flatLevel, boxes: [...flatLevel.boxes, { kind: "wall", min: [-20, 0, 2], max: [20, 3, 2.4] }] };

/** The mode of a guard that looks away, after a human moved to the side for half a second. */
function modeAfterMove(meters: number, input: Partial<PlayerInput>, level: Level = flatLevel): string | undefined {
  const simulation = createSimulation(level);
  simulation.addPlayer(HUMAN, undefined, undefined, { at: { position: [0, 0, 5], yaw: 0 } });
  const guard: LevelEnemy = { name: "SPAWN_ENEMY_1", position: [0, 0, 5 - meters], yaw: 0, character: "opponent" };
  simulation.addBot(BOT, guard);
  for (let i = 0; i < secondsToTicks(0.5); i += 1) {
    simulation.queueInput(HUMAN, makeInput({ moveRight: 0.9, moveForward: 0.45, ...input }));
    simulation.step();
  }
  return simulation.botMode(BOT);
}

describe("running steps", () => {
  it("a guard hears a run at 4.5 m", () => {
    expect(modeAfterMove(4.5, { run: true })).not.toBe("guard");
  });

  it("a guard does not hear a walk or a crouch", () => {
    expect(modeAfterMove(4.5, {})).toBe("guard");
    expect(modeAfterMove(4.5, { crouch: true, run: true })).toBe("guard");
  });

  it("a guard does not hear a run that is far away or behind a wall", () => {
    expect(modeAfterMove(10, { run: true })).toBe("guard");
    expect(modeAfterMove(4.5, { run: true }, walled)).toBe("guard");
  });
});
