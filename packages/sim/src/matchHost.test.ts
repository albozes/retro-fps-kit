import { describe, expect, it } from "vitest";
import { DEFAULT_CHARACTER, getCharacter, getWeapon } from "./catalog.ts";
import { stepPlayer } from "./player.ts";
import type { PlayerState } from "./player.ts";
import { TICK_SECONDS } from "./fixedClock.ts";
import { DEFAULT_LEVEL, getLevel } from "./level.ts";
import { createMatchHost } from "./matchHost.ts";
import type { MatchHost } from "./matchHost.ts";
import { PROTOCOL_VERSION, parseClientMessage } from "./protocol.ts";
import type { ServerMessage } from "./protocol.ts";
import { flatLevel, makeInput } from "./testHelpers.ts";

type Snapshot = Extract<ServerMessage, { type: "snapshot" }>;

function connect(host: MatchHost) {
  const received: ServerMessage[] = [];
  let deliver: (message: unknown) => void = () => {};
  let leave = () => {};
  const client = {
    received,
    closed: false,
    // JSON makes a copy, as a real connection does.
    send: (message: unknown) => deliver(JSON.parse(JSON.stringify(message))),
    leave: () => leave(),
    snapshot: () => received.findLast((message): message is Snapshot => message.type === "snapshot"),
  };
  host.connect({
    send: (message) => void received.push(JSON.parse(JSON.stringify(message))),
    close: () => (client.closed = true),
    onMessage: (listener) => (deliver = listener),
    onClose: (listener) => (leave = listener),
  });
  return client;
}

const join = { type: "join", version: PROTOCOL_VERSION };

describe("match host", () => {
  it("welcomes players and tells each player about the others", () => {
    const host = createMatchHost(flatLevel);
    const [a, b] = [connect(host), connect(host)];
    a.send(join);
    b.send(join);
    host.advance(TICK_SECONDS * 2);
    expect(a.received[0]).toEqual({ type: "welcome", playerId: 1, level: "flat" });
    expect(a.snapshot()?.you.id).toBe(1);
    expect(a.snapshot()?.others.map((player) => player.id)).toEqual([2]);
    b.leave();
    host.advance(TICK_SECONDS * 2);
    expect(a.snapshot()?.others).toEqual([]);
  });

  it("refuses the fifth player, an old client and a bad message", () => {
    const host = createMatchHost(flatLevel);
    for (let i = 0; i < 4; i += 1) connect(host).send(join);
    const cases = [
      [join, "full"],
      [{ type: "join", version: 0 }, "version"],
      [{ type: "input", input: { sequence: "1" } }, "badMessage"],
    ] as const;
    for (const [message, reason] of cases) {
      const client = connect(host);
      client.send(message);
      expect(client.received).toEqual([{ type: "refused", reason }]);
      expect(client.closed).toBe(true);
    }
    expect(host.playerCount()).toBe(4);
  });

  it("gives a player the start weapon of the character, or the weapon of the join message, and refuses an unknown weapon", () => {
    const host = createMatchHost(flatLevel);
    const plain = connect(host);
    plain.send(join);
    const armed = connect(host);
    armed.send({ ...join, weapon: "wrench" });
    const unknown = connect(host);
    unknown.send({ ...join, weapon: "no-such-weapon" });
    host.advance(TICK_SECONDS * 2);
    expect(plain.snapshot()?.you.weapon).toBe(getCharacter(DEFAULT_CHARACTER).weapon);
    expect(armed.snapshot()?.you.weapon).toBe("wrench");
    expect(armed.snapshot()?.you.ammo).toBe(getWeapon("wrench").magazine);
    expect(unknown.received).toEqual([{ type: "refused", reason: "badMessage" }]);
    expect(host.playerCount()).toBe(2);
  });

  it("gives a player the character of the join message, and refuses an unknown character", () => {
    const host = createMatchHost(flatLevel);
    const plain = connect(host);
    plain.send(join);
    const other = connect(host);
    other.send({ ...join, character: "opponent" });
    const unknown = connect(host);
    unknown.send({ ...join, character: "no-such-character" });
    const bad = connect(host);
    bad.send({ ...join, character: 7 });
    host.advance(TICK_SECONDS * 2);
    expect(plain.snapshot()?.you.character).toBe(DEFAULT_CHARACTER);
    expect(other.snapshot()?.you.character).toBe("opponent");
    expect(other.snapshot()?.you.weapon).toBe(getCharacter("opponent").weapon);
    expect(unknown.received).toEqual([{ type: "refused", reason: "badMessage" }]);
    expect(bad.received).toEqual([{ type: "refused", reason: "badMessage" }]);
    expect(host.playerCount()).toBe(2);
  });

  it("gives the same result as the prediction of the client", () => {
    const level = getLevel(DEFAULT_LEVEL);
    const host = createMatchHost(level);
    const client = connect(host);
    client.send(join);
    host.advance(TICK_SECONDS * 2);
    const predicted: PlayerState = { ...client.snapshot()!.you };
    for (let i = 1; i <= 400; i += 1) {
      const input = makeInput({
        sequence: i,
        moveForward: Math.cos(i / 30),
        moveRight: Math.sin(i / 17),
        yaw: i / 60,
        jump: i % 40 < 5,
        fire: i % 100 < 60,
        reload: i === 350,
      });
      stepPlayer(predicted, input, level);
      client.send({ type: "input", input });
      host.advance(TICK_SECONDS);
    }
    expect(client.snapshot()?.acknowledged).toBe(400);
    expect(client.snapshot()?.you).toEqual(predicted);
  });
});

describe("message check", () => {
  it("accepts a correct input", () => {
    const input = makeInput({ moveForward: 1 });
    expect(parseClientMessage({ type: "input", input })).toEqual({ type: "input", input });
  });

  it.each([
    { moveForward: 2 },
    { moveRight: NaN },
    { yaw: Infinity },
    { pitch: "0" },
    { fire: 1 },
    { sequence: 0 },
    { sequence: 1.5 },
    { viewTick: null },
  ])("refuses %o", (change) => {
    expect(parseClientMessage({ type: "input", input: { ...makeInput(), ...change } })).toBeUndefined();
  });

  it.each([null, 1, "join", [], {}, { type: "other" }, { type: "join" }])("refuses %o", (message) => {
    expect(parseClientMessage(message)).toBeUndefined();
  });
});
