import { expect, test } from "vitest";
import { checkScene, createSceneRun, packInputs, scoutScene, unpackInputs } from "./scene.ts";
import type { SceneData } from "./scene.ts";

const room: SceneData = {
  version: 1,
  id: "test-room",
  level: "start",
  mode: "mission",
  seconds: 8,
  guards: [{ id: "g", character: "opponent", at: [3, 0, -1], yaw: 0 }],
  cast: [
    { id: "one", character: "player", weapon: "blaster", at: [0, 0, 7], yaw: 0, neverDies: true, script: [{ do: "walk", to: [0, 0, 4], run: true, fight: true }, { do: "fight", seconds: 6, kills: 1 }] },
  ],
};
const one = room.cast[0]!;

test("a scripted actor walks and beats an opponent, and the same scene gives the same action", () => {
  const first = scoutScene(room);
  expect(first.events.some(({ event }) => event.type === "hit" && event.attacker === 1 && event.killed)).toBe(true);
  expect(scoutScene(room).hashes).toEqual(first.hashes);
  expect(scoutScene({ ...room, seed: 3 }).hashes).not.toEqual(first.hashes);
});

test("an actor walks to its mark", () => {
  const run = createSceneRun({ ...room, guards: [], cast: [{ ...one, script: [{ do: "walk", to: [-3, 0, -1] }] }] });
  for (let tick = 0; tick < 300; tick += 1) run.step();
  const { x, z } = run.people()[0]!.state;
  expect(Math.hypot(x + 3, z + 1)).toBeLessThan(0.6);
});

test("a recording keeps its inputs and plays the same way each time", () => {
  const inputs = Array.from({ length: 60 }, (_, tick) => ({ moveRight: 0, moveForward: 1, yaw: 0, pitch: 0, jump: false, fire: tick > 30, reload: false, run: true, crouch: false, interact: false }));
  expect(unpackInputs(JSON.parse(JSON.stringify(packInputs(inputs))))).toEqual(inputs);
  const { script: _, ...actor } = one;
  const recorded: SceneData = { ...room, seconds: 2, cast: [{ ...actor, recording: packInputs(inputs) }] };
  const first = scoutScene(recorded);
  expect(first.events.some(({ event }) => event.type === "shot" && event.player === 1)).toBe(true);
  expect(scoutScene(recorded).hashes).toEqual(first.hashes);
});

test("a bad scene says what is wrong", () => {
  expect(() => checkScene({ ...room, version: 9 })).toThrow("version 9");
  expect(() => checkScene({ ...room, cast: [{ ...one, character: "nobody" }] })).toThrow('unknown character "nobody"');
  expect(() => createSceneRun({ ...room, guards: ["SPAWN_ENEMY_99"] })).toThrow("SPAWN_ENEMY_99");
  expect(() => createSceneRun(room).idOf("two")).toThrow('no person "two"');
});
