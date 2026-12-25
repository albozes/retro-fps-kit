import { describe, expect, it } from "vitest";
import { botTuning } from "./bot.ts";
import { TICK_RATE, TICK_SECONDS } from "./fixedClock.ts";
import { createMatchHost } from "./matchHost.ts";
import { PROTOCOL_VERSION } from "./protocol.ts";
import { createSimulation } from "./simulation.ts";
import { flatLevel, makeInput } from "./testHelpers.ts";
import type { Level } from "./level.ts";
import type { ServerMessage } from "./protocol.ts";

type Snapshot = Extract<ServerMessage, { type: "snapshot" }>;

function connect(host: ReturnType<typeof createMatchHost>) {
  const received: ServerMessage[] = [];
  let deliver: (message: unknown) => void = () => {};
  let leave = () => {};
  host.connect({
    send: (message) => void received.push(JSON.parse(JSON.stringify(message))),
    close: () => {},
    onMessage: (listener) => (deliver = listener),
    onClose: (listener) => (leave = listener),
  });
  deliver({ type: "join", version: PROTOCOL_VERSION });
  return {
    snapshot: () => received.findLast((message): message is Snapshot => message.type === "snapshot"),
    leave: () => leave(),
  };
}

describe("mission", () => {
  it("marks a guard as calm until it sees a player", () => {
    // A guard 10 m in front of the spawn at z = 5. Yaw 0 turns its back to the player, yaw pi faces the player.
    const calmFor = (yaw: number) => {
      const arena: Level = {
        ...flatLevel,
        spawns: [flatLevel.spawns[0]!],
        enemies: [{ name: "SPAWN_ENEMY_1", position: [0, 0, -5], yaw, character: "opponent" }],
      };
      const host = createMatchHost(arena, "mission");
      const player = connect(host);
      host.advance(0.1);
      const states = [player.snapshot()!.others[0]!.calm];
      for (let tick = 0; tick < TICK_RATE * 2; tick += 1) {
        host.advance(TICK_SECONDS);
        states.push(player.snapshot()!.others[0]!.calm);
      }
      return states;
    };
    expect(calmFor(0).every((calm) => calm === true)).toBe(true);
    expect(calmFor(Math.PI).at(-1)).toBeUndefined();
  });

  it("restarts at the checkpoint after the death of all players, and clears the bots after the last player leaves", () => {
    // Two guards 10 m in front of the spawn at z = 5. They see the player at once.
    const arena: Level = {
      ...flatLevel,
      spawns: [flatLevel.spawns[0]!],
      enemies: [
        { name: "SPAWN_ENEMY_1", position: [-1, 0, -5], yaw: Math.PI, character: "opponent" },
        { name: "SPAWN_ENEMY_2", position: [1, 0, -5], yaw: Math.PI, character: "opponent" },
        { name: "SPAWN_ENEMY_3", position: [0, 0, -6], yaw: Math.PI, character: "opponent", action: "wait" },
      ],
    };
    const host = createMatchHost(arena, "mission");
    const player = connect(host);
    host.advance(0.1);
    const firstIds = player.snapshot()!.others.map((other) => other.id);
    // The actor with an action is not a bot.
    expect(firstIds.length).toBe(2);

    // The guards kill the idle player. Then the player respawns, and the living guards are back at their posts.
    let wasDown = false;
    let back = false;
    for (let second = 0; second < 60 && !back; second += 1) {
      for (let tick = 0; tick < 60; tick += 1) {
        host.advance(TICK_SECONDS);
        wasDown ||= player.snapshot()?.you.alive === false;
      }
      back = wasDown && player.snapshot()!.you.alive;
    }
    expect(back).toBe(true);
    const others = player.snapshot()!.others;
    // The same guards (dead guards would stay down), at their posts, with full health.
    expect(others.map((other) => other.id)).toEqual(firstIds);
    expect(others.every((other) => other.alive && other.health === botTuning("normal").health)).toBe(true);

    player.leave();
    const next = connect(host);
    host.advance(0.1);
    const fresh = next.snapshot()!.others;
    expect(fresh.length).toBe(2);
    expect(fresh.every((other) => other.alive && !firstIds.includes(other.id))).toBe(true);
  });

  it("saves a checkpoint at a calm place, keeps dead guards down and respawns the player there", () => {
    const simulation = createSimulation(flatLevel, { checkpoints: { calmSeconds: 1 } });
    simulation.addPlayer(1);
    simulation.addPlayer(2);
    const step = (seconds: number, inputs: Record<number, Partial<Parameters<typeof makeInput>[0]>> = {}) => {
      for (let tick = 0; tick < seconds * TICK_RATE; tick += 1) {
        for (const id of [1, 2]) simulation.queueInput(id, makeInput(inputs[id] ?? {}));
        simulation.step();
      }
    };
    // No bots: each place is calm. Player 1 walks forward, and the checkpoint follows it.
    step(1.5);
    const first = simulation.checkpoint(1)!;
    expect(first).toBeDefined();
    step(1.5, { 1: { moveForward: 1 } });
    step(1.5);
    const second = simulation.checkpoint(1)!;
    expect(Math.hypot(second.position[0] - first.position[0], second.position[2] - first.position[2])).toBeGreaterThan(3);

    // A bot that falls stays down after a checkpoint restart. A living bot goes back to its post.
    simulation.addBot(100, { name: "SPAWN_ENEMY_1", position: [20, 0, 20], yaw: 0, character: "opponent" });
    simulation.addBot(101, { name: "SPAWN_ENEMY_2", position: [-20, 0, 20], yaw: 0, character: "opponent" });
    const dead = simulation.players().find((player) => player.id === 100)!;
    dead.alive = false;
    const living = simulation.players().find((player) => player.id === 101)!;
    living.x = 5;
    simulation.resetBots();
    expect(simulation.players().find((player) => player.id === 100)!.alive).toBe(false);
    expect(simulation.players().find((player) => player.id === 101)!.x).toBe(-20);

    // Player 1 dies and respawns at the checkpoint, not at its spawn point.
    const one = simulation.players().find((player) => player.id === 1)!;
    one.health = 0;
    one.alive = false;
    one.respawnTicks = 2;
    step(0.1);
    expect(one.alive).toBe(true);
    expect(one.x).toBeCloseTo(second.position[0], 6);
    expect(one.z).toBeCloseTo(second.position[2], 6);
  });
});

describe("regeneration", () => {
  it("gives a player health back after some seconds without damage", () => {
    const rule = { afterSeconds: 2, healthPerSecond: 10 };
    const simulation = createSimulation(flatLevel, { regenerate: rule });
    simulation.addPlayer(1);
    simulation.addPlayer(2);
    // Player 2 shoots player 1 once in the body. The spawns face each other at 10 m.
    // The hit test needs a few ticks of history first.
    for (let tick = 0; tick < 5; tick += 1) simulation.step();
    const one = simulation.players().find((player) => player.id === 1)!;
    const two = simulation.players().find((player) => player.id === 2)!;
    const pitch = Math.atan2(1.1 - 1.62, Math.hypot(one.x - two.x, one.z - two.z));
    simulation.queueInput(2, makeInput({ fire: true, yaw: two.yaw, pitch }));
    simulation.step();
    simulation.step();
    const hurt = one.health;
    expect(hurt).toBeLessThan(100);
    for (let tick = 0; tick < 1.5 * TICK_RATE; tick += 1) simulation.step();
    expect(one.health).toBe(hurt);
    for (let tick = 0; tick < 1.5 * TICK_RATE; tick += 1) simulation.step();
    expect(one.health).toBeGreaterThan(hurt);
    for (let tick = 0; tick < 10 * TICK_RATE; tick += 1) simulation.step();
    expect(one.health).toBe(100);
  });
});
