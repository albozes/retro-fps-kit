import { expect, it } from "vitest";
import { getLevel } from "./level.ts";
import { buildNavGrid } from "./navGrid.ts";
import { newObjects, solidObjects } from "./objects.ts";
import { createSimulation } from "./simulation.ts";
import type { GameEvent } from "./simulation.ts";
import { makeInput, playerOf } from "./testHelpers.ts";

it("the goals of a level count in their order: repair, open the door, beat the enemies, reach the place", () => {
  const level = getLevel("start");
  const simulation = createSimulation(level, { mission: true });
  simulation.addPlayer(1);
  simulation.addBot(100, level.enemies![0]!);
  const player = playerOf(simulation, 1);
  const events: GameEvent[] = [];
  const act = (seconds: number, input: Parameters<typeof makeInput>[0] = {}) => {
    for (let i = 0; i < Math.round(seconds * 60); i += 1) {
      simulation.queueInput(1, makeInput(input));
      events.push(...simulation.step());
    }
  };
  const stand = (x: number, z: number) => Object.assign(player, { x, y: 0, z, vx: 0, vy: 0, vz: 0, health: 100 });
  const done = () => simulation.objects().map((state) => state.done);

  // The door has no power, and it stops the player.
  stand(0, -3);
  act(0.1, { interact: true });
  expect(done()).toEqual([false, false]);
  act(0.5, { moveForward: 1 });
  expect(player.z).toBeGreaterThan(-3.7);

  // A shot does not repair. The wrench does, in 3 seconds, and only while the button is down.
  stand(-5.3, 2.5);
  act(0.5, { fire: true, pitch: -0.5 });
  expect(simulation.objects()[0]!.work).toBe(0);
  simulation.setWeapon(1, "wrench");
  act(1);
  act(2, { fire: true, pitch: -0.5 });
  act(1, { pitch: -0.5 });
  expect(simulation.objects()[0]!.work).toBeCloseTo(2, 1);
  expect(events.some((event) => event.type === "hit")).toBe(false);
  act(1.1, { fire: true, pitch: -0.5 });
  expect(done()).toEqual([true, false]);

  // Now the door opens, and the way is free.
  stand(0, -3);
  act(0.1, { interact: true });
  expect(done()).toEqual([true, true]);

  // The place to reach does not count before the other goals.
  stand(0, -15);
  act(0.1);
  expect(simulation.won()).toBe(false);
  simulation.removePlayer(100);
  act(0.1);
  expect(simulation.won()).toBe(true);
  expect(events.filter((event) => event.type === "goal")).toEqual([{ type: "goal", player: 1 }]);
  simulation.resetMission();
  expect(done()).toEqual([false, false]);
});

it("closed doors stop the walk grid of the enemies, and open ones do not", () => {
  const level = getLevel("start");
  const states = newObjects(level);
  const way = (grid: ReturnType<typeof buildNavGrid>) => grid.distancesTo(grid.nodeAt(0, 0.1, 2))[grid.nodeAt(0, 0.1, -10)];
  expect(way(buildNavGrid(level, undefined, solidObjects(level, states)))).toBe(Infinity);
  states[1] = { done: true, work: 0 };
  expect(way(buildNavGrid(level, undefined, solidObjects(level, states)))).toBeLessThan(15);
});
