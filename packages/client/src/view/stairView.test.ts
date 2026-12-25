import { TICK_RATE, createSimulation } from "@kit/sim";
import { stairLevel } from "@kit/sim/src/testHelpers.ts";
import type { PlayerInput } from "@kit/sim";
import { describe, expect, it } from "vitest";
import { createStairView } from "./stairView.ts";

const FRAMES_PER_TICK = 2;
const FRAME_SECONDS = 1 / (TICK_RATE * FRAMES_PER_TICK);

let sequence = 0;

function input(moveForward: number, yaw: number, run: boolean): PlayerInput {
  sequence += 1;
  return { sequence, moveRight: 0, moveForward, yaw, pitch: 0, jump: false, fire: false, reload: false, run, crouch: false, viewTick: Number.MAX_SAFE_INTEGER };
}

/**
 * Walks the player of the real simulation up a stair.
 * It draws two frames for each tick, with the feet between the two ticks, as the game does.
 * Gives the feet height and the camera height of each frame on the flight.
 */
function climb(run: boolean): { feet: number[]; camera: number[] } {
  const level = stairLevel;
  const simulation = createSimulation(level);
  simulation.addPlayer(1);
  const player = () => simulation.players().find(({ id }) => id === 1)!;
  const yaw = level.spawns[0]!.yaw;
  const view = createStairView();
  const feet: number[] = [];
  const camera: number[] = [];
  let before = player().y;
  for (let tick = 0; tick < TICK_RATE * 5 && player().y < 4.4; tick += 1) {
    simulation.queueInput(1, input(1, yaw, run));
    simulation.step();
    const after = player();
    for (let frame = 1; frame <= FRAMES_PER_TICK; frame += 1) {
      const y = before + ((after.y - before) * frame) / FRAMES_PER_TICK;
      const shown = view.update(y, after.onGround, FRAME_SECONDS);
      // From the third step: the camera speeds up at the foot of the stairs, and the test measures the even climb.
      if (after.y > 0.8) {
        feet.push(y);
        camera.push(shown);
      }
    }
    before = after.y;
  }
  return { feet, camera };
}

function speeds(heights: number[]): number[] {
  return heights.slice(1).map((height, i) => (height - heights[i]!) / FRAME_SECONDS);
}

describe("stair view", () => {
  for (const run of [false, true]) {
    it(`climbs the stairs at an even speed (${run ? "run" : "walk"})`, () => {
      const { feet, camera } = climb(run);
      expect(feet.length).toBeGreaterThan(20);
      const feetSpeeds = speeds(feet);
      const cameraSpeeds = speeds(camera);
      const mean = cameraSpeeds.reduce((sum, speed) => sum + speed, 0) / cameraSpeeds.length;
      // Without the filter, the view stops between the steps and then jumps at more than 2.5 times the mean speed.
      expect(Math.max(...feetSpeeds)).toBeGreaterThan(2.5 * mean);
      expect(Math.min(...feetSpeeds)).toBe(0);
      expect(Math.max(...cameraSpeeds)).toBeLessThan(1.35 * mean);
      expect(Math.min(...cameraSpeeds)).toBeGreaterThan(0.65 * mean);
      // The camera stays near the feet, and never above them.
      for (let i = 0; i < feet.length; i += 1) {
        expect(feet[i]! - camera[i]!).toBeLessThan(0.65);
        expect(camera[i]!).toBeLessThanOrEqual(feet[i]! + 1e-9);
      }
    });
  }

  it("follows a jump without a delay", () => {
    const view = createStairView();
    view.update(0, true, FRAME_SECONDS);
    let y = 0;
    for (let frame = 0; frame < 10; frame += 1) {
      y += 0.06;
      expect(view.update(y, false, FRAME_SECONDS)).toBe(y);
    }
  });

  it("moves at once to a far place, for example a new spawn", () => {
    const view = createStairView();
    view.update(0, true, FRAME_SECONDS);
    expect(view.update(5, true, FRAME_SECONDS)).toBe(5);
  });

  it("does not move on flat ground", () => {
    const view = createStairView();
    for (let frame = 0; frame < 10; frame += 1) expect(view.update(1.5, true, FRAME_SECONDS)).toBe(1.5);
  });
});
