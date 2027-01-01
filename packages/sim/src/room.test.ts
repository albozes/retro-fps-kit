import { describe, expect, it } from "vitest";
import { TICK_SECONDS } from "./fixedClock.ts";
import { getLevel } from "./level.ts";
import { PROTOCOL_VERSION } from "./protocol.ts";
import type { ServerMessage } from "./protocol.ts";
import { createRoom } from "./room.ts";
import type { Room } from "./room.ts";
import { createSimulation } from "./simulation.ts";
import type { GameEvent } from "./simulation.ts";
import { flatLevel } from "./testHelpers.ts";
import { checkSetup, cleanName, createVersus, roomPoints, versusDefaults, versusSimulation } from "./versus.ts";
import type { VersusSetup } from "./versus.ts";

function enter(room: Room, name: string) {
  const got: ServerMessage[] = [];
  let deliver: (message: unknown) => void = () => {};
  let leave = () => {};
  room.connect({
    send: (message) => void got.push(JSON.parse(JSON.stringify(message))),
    close: () => {},
    onMessage: (listener) => void (deliver = listener),
    onClose: (listener) => void (leave = listener),
  });
  deliver({ type: "join", version: PROTOCOL_VERSION, name });
  return {
    got,
    send: (message: unknown) => deliver(message),
    leave: () => leave(),
    room: () => got.findLast((m) => m.type === "room")?.room,
    snapshot: () => got.findLast((m) => m.type === "snapshot"),
  };
}

const hit = (attacker: number, victim: number, zone: "head" | "body" = "body"): GameEvent => ({ type: "hit", attacker, victim, zone, damage: 100, killed: true, point: [0, 0, 0] });

function versusOf(changes: Partial<VersusSetup>, players = 2) {
  const setup = { ...versusDefaults, ...changes };
  const simulation = createSimulation(flatLevel, { versus: { ...versusSimulation(setup), spawns: flatLevel.spawns } });
  const versus = createVersus(setup, simulation);
  for (let id = 1; id <= players; id += 1) simulation.addPlayer(id, versus.join(id, `P${id}`, "blaster"));
  return { versus, simulation };
}

describe("room", () => {
  it("gives each member a costume color by the place in the room, and the match shows it", () => {
    const room = createRoom();
    const [a, b, c] = [enter(room, "Ada"), enter(room, "Bo"), enter(room, "Cy")];
    const costumes = () => c.room()?.members.map(({ costume }) => costume);
    expect(costumes()).toEqual([0, 1, 2]);
    // The color stays with the member, not with the character.
    b.send({ type: "choose", character: "opponent", weapon: "wrench" });
    expect(costumes()).toEqual([0, 1, 2]);
    a.send({ type: "start" });
    room.advance(TICK_SECONDS * 2);
    const seen = c.snapshot();
    expect(seen?.type === "snapshot" && [seen.you.costume, ...seen.others.filter(({ bot }) => !bot).map(({ costume }) => costume)]).toEqual([2, undefined, 1]);
    // A friend who leaves does not change the colors of the others. The next one takes the free place.
    b.leave();
    expect(costumes()).toEqual([0, 2]);
    enter(room, "Di");
    expect(costumes()).toEqual([0, 2, 1]);
  });

  it("has a leader who picks the rules and starts the match for all", () => {
    const room = createRoom();
    const [a, b] = [enter(room, "Ada"), enter(room, "Bo")];
    expect(a.room()?.members.map(({ name }) => name)).toEqual(["Ada", "Bo"]);
    expect(b.room()?.leader).toBe(a.room()?.you);
    b.send({ type: "start" });
    b.send({ type: "setup", setup: { ...versusDefaults, minutes: 10 } });
    expect(a.room()).toMatchObject({ playing: false, setup: versusDefaults });
    a.send({ type: "setup", setup: { ...versusDefaults, mode: "team", level: "start" } });
    a.send({ type: "start" });
    room.advance(TICK_SECONDS * 2);
    for (const player of [a, b]) {
      expect(player.got.find((m) => m.type === "welcome")).toMatchObject({ level: "start" });
      expect(player.snapshot()?.versus).toMatchObject({ mode: "team", over: false });
      expect(player.snapshot()?.versus?.scores.map(({ name }) => name).sort()).toEqual(["Ada", "Bo"]);
    }
  });

  it("gives the lead to the next member, and lets a late friend into the running match", () => {
    const room = createRoom();
    const [a, b] = [enter(room, "Ada"), enter(room, "Bo")];
    a.send({ type: "start" });
    const c = enter(room, "Cy");
    room.advance(TICK_SECONDS * 2);
    expect(c.snapshot()?.others.length).toBe(2);
    a.leave();
    room.advance(TICK_SECONDS * 2);
    expect(b.room()?.leader).toBe(b.room()?.you);
    expect(b.snapshot()?.others.length).toBe(1);
    b.send({ type: "lobby" });
    expect(c.room()?.playing).toBe(false);
  });

  it("counts a win and each knockout of the other modes with the same points", () => {
    const { versus } = versusOf({ mode: "deathmatch" });
    versus.step([hit(2, 1), ...Array.from({ length: 15 }, () => hit(1, 2))]);
    expect(roomPoints(versus.state(), 1)).toEqual({ points: 1700, won: true });
    expect(roomPoints(versus.state(), 2)).toEqual({ points: 100, won: false });
  });

  it("counts the points of a rule module in a team mission only, also in the room total", () => {
    const given: GameEvent[] = [{ type: "points", player: 1, points: 140 }, hit(1, 100), { type: "goal", player: 1 }];
    const { versus } = versusOf({ mode: "team" });
    versus.step(given);
    expect(versus.state().scores[0]).toMatchObject({ id: 1, score: 440, bonus: 140, knockouts: 1 });
    expect(roomPoints(versus.state(), 1).points).toBe(440);
    const other = versusOf({ mode: "deathmatch" }).versus;
    other.step(given.slice(0, 1));
    expect(other.state().scores.map(({ score }) => score)).toEqual([0, 0]);
  });

  it("refuses a fifth player and bad rules", () => {
    const room = createRoom();
    for (const name of ["a", "b", "c", "d"]) enter(room, name);
    expect(enter(room, "e").got).toContainEqual({ type: "refused", reason: "full" });
    expect(checkSetup({ ...versusDefaults, minutes: 999 })).toBeUndefined();
    expect(checkSetup({ ...versusDefaults, level: "toString" })).toBeUndefined();
    expect(cleanName("  A\u0000\u202e  very long name indeed ")).toBe("A very long na");
  });
});

describe("versus", () => {
  it("deathmatch: the target ends the match, and a fall into the water costs a point", () => {
    const { versus } = versusOf({ mode: "deathmatch" });
    versus.step([{ type: "drown", player: 2 }]);
    expect(versus.state().scores.at(-1)).toMatchObject({ id: 2, score: -1 });
    versus.step(Array.from({ length: 15 }, () => hit(1, 2, "head")));
    expect(versus.state()).toMatchObject({ over: true, winners: [1] });
    expect(versus.state().scores[0]).toMatchObject({ knockouts: 15, heads: 15 });
  });

  it("the clock ends the match, and equal players share the win", () => {
    const { versus } = versusOf({ minutes: 3 });
    for (let tick = 0; tick < 3 * 60 * 60; tick += 1) versus.step([]);
    expect(versus.state()).toMatchObject({ over: true, secondsLeft: 0, winners: [1, 2] });
  });

  it("last one standing: a player without lives stays down", () => {
    const { versus, simulation } = versusOf({ mode: "last" }, 3);
    versus.step([hit(1, 2), hit(1, 2), hit(1, 2)]);
    expect(versus.state().over).toBe(false);
    const down = simulation.players()[1]!;
    down.alive = false;
    for (let tick = 0; tick < 300; tick += 1) simulation.step();
    expect(down.alive).toBe(false);
    versus.step([hit(3, 1), hit(3, 1), hit(3, 1)]);
    expect(versus.state().winners).toEqual([3]);
  });
});

describe("the start of a match", () => {
  it("puts players at different places in different matches", () => {
    const starts = new Set(
      Array.from({ length: 12 }, (_, i) => {
        const simulation = createSimulation(getLevel("start"), { versus: versusSimulation({ ...versusDefaults, level: "start" }, i / 12) });
        simulation.addPlayer(1, "blaster", "player");
        const { x, z } = simulation.players()[0]!;
        return `${x} ${z}`;
      }),
    );
    expect(starts.size).toBeGreaterThanOrEqual(3);
  });
});
