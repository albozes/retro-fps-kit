import { beforeEach, describe, expect, it } from "vitest";
import { damageFor, getCharacter, getWeapon } from "./catalog.ts";
import movement from "@game/data/movement.json" with { type: "json" };
import tuning from "@game/data/world.json" with { type: "json" };
import { TICK_RATE, secondsToTicks } from "./fixedClock.ts";
import { raycastTargets } from "./hitTest.ts";
import { DEFAULT_LEVEL, getLevel, raycastLevel } from "./level.ts";
import type { Level } from "./level.ts";
import { createSimulation } from "./simulation.ts";
import type { GameEvent, Simulation } from "./simulation.ts";
import { flatLevel, makeInput, playerOf } from "./testHelpers.ts";
import type { PlayerInput } from "./player.ts";

const character = getCharacter("player");
const weapon = getWeapon(character.weapon);

function run(simulation: Simulation, ticks: number, inputs: Record<number, Partial<PlayerInput>> = {}): GameEvent[] {
  const events: GameEvent[] = [];
  for (let i = 0; i < ticks; i += 1) {
    for (const [id, input] of Object.entries(inputs)) simulation.queueInput(Number(id), makeInput(input));
    events.push(...simulation.step());
  }
  return events;
}

const hits = (events: GameEvent[]) => events.filter((event) => event.type === "hit");

let simulation: Simulation;
beforeEach(() => {
  simulation = createSimulation(flatLevel);
  simulation.addPlayer(1);
});

describe("movement", () => {
  it("reaches the character speed, also on a diagonal", () => {
    run(simulation, TICK_RATE, { 1: { moveForward: 1 } });
    expect(Math.hypot(playerOf(simulation, 1).vx, playerOf(simulation, 1).vz)).toBeCloseTo(character.moveSpeed, 5);
    run(simulation, TICK_RATE, { 1: { moveForward: 1, moveRight: 1 } });
    expect(Math.hypot(playerOf(simulation, 1).vx, playerOf(simulation, 1).vz)).toBeCloseTo(character.moveSpeed, 5);
  });

  it("moves in the view direction", () => {
    run(simulation, 30, { 1: { moveForward: 1, yaw: -Math.PI / 2 } });
    expect(playerOf(simulation, 1).x).toBeGreaterThan(1);
    run(simulation, 60, { 1: { moveRight: 1, yaw: 0 } });
    expect(playerOf(simulation, 1).vx).toBeCloseTo(character.moveSpeed, 5);
  });

  it("jumps once for each press and lands again", () => {
    let top = 0;
    for (let i = 0; i < 120; i += 1) {
      run(simulation, 1, { 1: { jump: true } });
      top = Math.max(top, playerOf(simulation, 1).y);
    }
    expect(top).toBeGreaterThan(1.1);
    expect(top).toBeLessThan(1.4);
    expect(playerOf(simulation, 1).y).toBeCloseTo(0, 3);
    expect(playerOf(simulation, 1).onGround).toBe(true);
  });

  it("gives no advantage to a client that sends too many inputs", () => {
    for (let i = 0; i < 1000; i += 1) simulation.queueInput(1, makeInput({ moveForward: 1 }));
    run(simulation, 60);
    const walked = 5 - playerOf(simulation, 1).z;
    expect(walked).toBeLessThan((character.moveSpeed * tuning.inputQueueLimit * 1.1) / TICK_RATE);
  });

  it("keeps a player inside a closed room on random paths", () => {
    const level = getLevel("start");
    const room = createSimulation(level);
    room.addPlayer(1);
    let seed = 1;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let leg = 0; leg < 300; leg += 1) {
      const input = { moveForward: 1, moveRight: random() * 2 - 1, yaw: random() * 7, jump: random() > 0.5 };
      run(room, 20, { 1: input });
      const { x, y, z } = playerOf(room, 1);
      expect(Math.abs(x)).toBeLessThanOrEqual(7);
      expect(Math.abs(z + 4)).toBeLessThanOrEqual(13);
      expect(y).toBeGreaterThanOrEqual(0);
      const half = movement.halfWidth;
      const inside = level.boxes.filter(
        ({ min, max }) =>
          x + half > min[0] && x - half < max[0] && z + half > min[2] && z - half < max[2] &&
          y + movement.height > min[1] && y < max[1],
      );
      expect(inside).toEqual([]);
    }
  });

  it("stops a player that sends no input", () => {
    run(simulation, 30, { 1: { moveForward: 1, jump: true } });
    run(simulation, 90);
    expect(playerOf(simulation, 1)).toMatchObject({ vx: 0, vz: 0, onGround: true });
  });
});

describe("hit zones", () => {
  const target = { id: 2, character: "player", x: 0, y: 0, z: -5, yaw: Math.PI };
  const shoot = (x: number, y: number) => raycastTargets([target], [x, y, 0], [0, 0, -1], 50)?.zone;

  it("finds each zone at its height", () => {
    expect(shoot(0, 1.7)).toBe("head");
    expect(shoot(0, 1.1)).toBe("body");
    // The arms hold the weapon in front of the chest.
    expect(shoot(0.2, 1.4)).toBe("limb");
    expect(shoot(-0.2, 0.3)).toBe("limb");
    expect(shoot(0.2, 0.3)).toBe("limb");
    expect(shoot(0, 2)).toBeUndefined();
    expect(shoot(0.6, 1)).toBeUndefined();
  });

  it("turns the zones with the character", () => {
    // From the front, nothing is 0.4 m to the side at hand height. From the side, the arms reach forward to there.
    expect(shoot(-0.4, 1.42)).toBeUndefined();
    const side = { ...target, yaw: Math.PI / 2 };
    expect(raycastTargets([side], [-0.4, 1.42, 0], [0, 0, -1], 50)?.zone).toBe("limb");
  });

  it("does more damage for head than body, and more for body than limbs", () => {
    expect(damageFor(weapon, "head", 100)).toBeGreaterThan(damageFor(weapon, "body", 100));
    expect(damageFor(weapon, "body", 100)).toBeGreaterThan(damageFor(weapon, "limb", 100));
  });
});

describe("shots", () => {
  /** The pitch from the eye to a height on the other player. */
  const pitchTo = (height: number) => Math.atan2(height - movement.eyeHeight, 10);

  beforeEach(() => {
    simulation.addPlayer(2);
    run(simulation, 2);
  });

  it("damages the other player, kills and gives a new spawn with full health", () => {
    const pitch = pitchTo(1.1);
    const events = hits(run(simulation, 60, { 1: { fire: true, pitch } }));
    expect(events.length).toBeGreaterThanOrEqual(Math.ceil(character.health / weapon.damage));
    expect(events[0]).toMatchObject({ attacker: 1, victim: 2, zone: "body", damage: weapon.damage, killed: false });
    expect(events.at(-1)).toMatchObject({ killed: true });
    expect(playerOf(simulation, 2).alive).toBe(false);
    const later = run(simulation, secondsToTicks(tuning.respawnSeconds) + 1, { 1: {} });
    expect(later).toContainEqual(expect.objectContaining({ type: "spawn", player: 2 }));
    expect(playerOf(simulation, 2)).toMatchObject({ alive: true, health: character.health });
  });

  it("kills a player with full health with one head hit", () => {
    expect(playerOf(simulation, 2).health).toBe(character.health);
    const events = run(simulation, 1, { 1: { fire: true, pitch: pitchTo(1.65) } });
    expect(hits(events)).toEqual([expect.objectContaining({ zone: "head", killed: true, damage: character.health })]);
    expect(playerOf(simulation, 2)).toMatchObject({ alive: false, health: 0 });
  });

  it("keeps the fire rate, the magazine and the reload time of the data file", () => {
    const shotTicks: number[] = [];
    for (let i = 0; i < 240; i += 1) {
      const events = run(simulation, 1, { 1: { fire: true, yaw: Math.PI } });
      if (events.some((event) => event.type === "shot")) shotTicks.push(i);
    }
    const gaps = shotTicks.slice(1).map((tick, index) => tick - shotTicks[index]!);
    const cooldown = secondsToTicks(1 / weapon.shotsPerSecond);
    expect(gaps.slice(0, weapon.magazine - 1)).toEqual(Array(weapon.magazine - 1).fill(cooldown));
    // One tick starts the reload and one tick fires the next shot.
    expect(gaps[weapon.magazine - 1]).toBe(secondsToTicks(weapon.reloadSeconds) + 2);
  });

  it("is stopped by a wall", () => {
    const wall: Level = {
      ...flatLevel,
      boxes: [...flatLevel.boxes, { kind: "wall", min: [-2, 0, -1], max: [2, 3, 1] }],
    };
    const blocked = createSimulation(wall);
    blocked.addPlayer(1);
    blocked.addPlayer(2);
    run(blocked, 2);
    const events = run(blocked, 20, { 1: { fire: true, pitch: pitchTo(1.1) } });
    expect(hits(events)).toEqual([]);
    const shot = events.find((event) => event.type === "shot");
    expect(shot?.end[2]).toBeCloseTo(1, 5);
  });

  it("does not hit a new life at the place of the old death", () => {
    const aim = { fire: true, pitch: pitchTo(1.1) };
    const events = run(simulation, 60, { 1: aim });
    expect(hits(events).at(-1)).toMatchObject({ killed: true });
    playerOf(simulation, 1).ammo = weapon.magazine;
    const seenTick = simulation.tick();
    run(simulation, playerOf(simulation, 2).respawnTicks, { 1: {} });
    expect(playerOf(simulation, 2).alive).toBe(true);
    expect(hits(run(simulation, 1, { 1: { ...aim, viewTick: seenTick } }))).toEqual([]);
  });

  it("hits a moving target at the place that the shooter saw", () => {
    run(simulation, 30, { 1: {}, 2: { moveRight: 1, yaw: Math.PI } });
    const delay = 8;
    const seenTick = simulation.tick();
    const seen = { ...playerOf(simulation, 2) };
    run(simulation, delay, { 1: {}, 2: { moveRight: 1, yaw: Math.PI } });
    expect(Math.abs(playerOf(simulation, 2).x - seen.x)).toBeGreaterThan(0.8);

    const yaw = Math.atan2(-seen.x, 10);
    const aim = { yaw, pitch: Math.atan2(1.1 - movement.eyeHeight, Math.hypot(seen.x, 10)), fire: true };
    expect(hits(run(simulation, 1, { 1: { ...aim, viewTick: seenTick } }))).toHaveLength(1);
    run(simulation, 30, { 1: {} });
    expect(hits(run(simulation, 1, { 1: { ...aim, viewTick: 0 } })), "the rewind has a limit").toHaveLength(0);
  });
});

describe("equal results", () => {
  it("gives equal state for equal input", () => {
    const play = () => {
      const match = createSimulation(getLevel(DEFAULT_LEVEL));
      match.addPlayer(1);
      match.addPlayer(2);
      for (let i = 1; i < 600; i += 1) {
        const shared = { sequence: i, viewTick: i - 4, jump: i % 50 === 0 };
        match.queueInput(1, makeInput({ ...shared, moveRight: Math.sin(i / 20), fire: true, yaw: i / 300 }));
        match.queueInput(2, makeInput({ ...shared, moveForward: 1, yaw: Math.PI + i / 90 }));
        match.step();
      }
      return JSON.stringify(match.players());
    };
    expect(play()).toBe(play());
  });

  it("finds level boxes with a ray", () => {
    expect(raycastLevel(flatLevel, [0, 2, 0], [0, -1, 0], 50)).toBe(2);
    expect(raycastLevel(flatLevel, [0, 2, 0], [0, 1, 0], 50)).toBeUndefined();
    expect(raycastLevel(flatLevel, [0, 2, 0], [0, -1, 0], 1)).toBeUndefined();
  });
});
