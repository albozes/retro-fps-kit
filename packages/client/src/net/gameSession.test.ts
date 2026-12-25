import { DEFAULT_LEVEL, TICK_SECONDS, createMatchHost, directionFrom, eyePosition, getLevel, raycastLevel } from "@kit/sim";
import type { ClientMessage, GameEvent, MatchFlags, ServerMessage, Transport } from "@kit/sim";
import { expect, it } from "vitest";
import tuning from "@game/data/view/network.json" with { type: "json" };
import { createGameSession } from "./gameSession.ts";
import type { SessionEnd } from "./gameSession.ts";

const still = { moveRight: 0, moveForward: 0, yaw: 0, pitch: 0, jump: false, fire: false, reload: false, run: false, crouch: false };

/** A match with a fixed delay in each direction, measured in ticks. */
function createWorld(delayTicks: number, levelId = DEFAULT_LEVEL, flags: MatchFlags = {}) {
  const host = createMatchHost(getLevel(levelId), undefined, undefined, flags);
  let tick = 0;
  const mail: { at: number; deliver: () => void }[] = [];
  const post = (deliver: () => void) => void mail.push({ at: tick + delayTicks, deliver });

  return {
    now: () => tick * TICK_SECONDS,
    step() {
      tick += 1;
      while (mail[0] && mail[0].at <= tick) mail.shift()!.deliver();
      host.advance(TICK_SECONDS);
    },
    join() {
      let toServer: (message: unknown) => void = () => {};
      let toClient: (message: ServerMessage) => void = () => {};
      let closed = () => {};
      host.connect({
        send: (message) => {
          const text = JSON.stringify(message);
          post(() => toClient(JSON.parse(text) as ServerMessage));
        },
        close: () => post(() => closed()),
        onMessage: (listener) => (toServer = listener),
        onClose: () => {},
      });
      const transport: Transport<ClientMessage, ServerMessage> = {
        send: (message) => post(() => toServer(JSON.parse(JSON.stringify(message)))),
        close: () => {},
        onMessage: (listener) => (toClient = listener),
        onClose: (listener) => (closed = listener),
      };
      const events: GameEvent[] = [];
      const ends: SessionEnd[] = [];
      const session = createGameSession(
        transport,
        { onEvent: (event) => events.push(event), onEnd: (reason) => ends.push(reason) },
        this.now,
        // The gun of the starter.
        { weapon: "blaster" },
      );
      return { session, events, ends };
    },
  };
}

it.each([0, 3, 9])("predicts the own player without corrections at a delay of %i ticks", (delay) => {
  const world = createWorld(delay);
  const { session } = world.join();
  for (let i = 0; i < 40; i += 1) world.step();
  let worst = 0;
  for (let i = 0; i < 400; i += 1) {
    session.step({ ...still, moveForward: 1, moveRight: Math.sin(i / 9), yaw: i / 50, jump: i % 60 < 5 }, world.now());
    world.step();
    worst = Math.max(worst, session.lastCorrection());
  }
  expect(session.player()).toBeDefined();
  expect(worst).toBeLessThan(1e-9);
});

it("shows the other player smoothly and hits it where the screen shows it", () => {
  const world = createWorld(2);
  const shooter = world.join();
  const runner = world.join();
  for (let i = 0; i < 40; i += 1) world.step();

  let last: { x: number; z: number } | undefined;
  let largest = 0;
  let shots = 0;
  for (let i = 0; i < 900; i += 1) {
    runner.session.step({ ...still, yaw: Math.PI, moveRight: Math.floor(i / 40) % 2 === 0 ? 1 : -1 }, world.now());
    const target = shooter.session.others(world.now())[0]!;
    if (last) largest = Math.max(largest, Math.hypot(target.x - last.x, target.z - last.z));
    last = target.alive ? target : undefined;
    const own = shooter.session.player()!;
    const yaw = Math.atan2(-(target.x - own.x), -(target.z - own.z));
    const distance = Math.hypot(target.x - own.x, target.z - own.z);
    const pitch = Math.atan2(target.y + 1.2 - (own.y + 1.62), distance);
    // A pillar can stand between the players.
    const free = !raycastLevel(getLevel(DEFAULT_LEVEL), eyePosition(own), directionFrom(yaw, pitch), distance);
    if (shooter.session.step({ ...still, yaw, pitch, fire: target.alive && free }, world.now())) shots += 1;
    world.step();
  }
  const hits = shooter.events.filter((event) => event.type === "hit" && event.attacker === 1).length;
  // 6.6 m/s is 0.11 m for each tick. A larger step is visible as a jerk.
  expect(largest).toBeLessThan(0.16);
  expect(shots).toBeGreaterThan(8);
  expect(hits / shots).toBeGreaterThan(0.85);
});

it("hides a small correction and then removes it", () => {
  const world = createWorld(0);
  const { session } = world.join();
  for (let i = 0; i < 20; i += 1) world.step();
  session.step(still, world.now());
  session.player()!.x += 0.5;
  const before = session.viewPosition(1).x;
  for (let i = 0; i < 3; i += 1) world.step();
  expect(session.viewPosition(1).x).toBeCloseTo(before, 6);
  session.settle(tuning.errorHalfLifeSeconds * 10);
  expect(session.viewPosition(1).x).toBeCloseTo(before - 0.5, 2);
});

it("reports the reason when the server refuses the player", () => {
  const world = createWorld(0);
  const clients = Array.from({ length: 5 }, () => world.join());
  for (let i = 0; i < 5; i += 1) world.step();
  expect(clients.map((client) => client.ends)).toEqual([[], [], [], [], ["full"]]);
});
