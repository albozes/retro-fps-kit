import { readFileSync } from "node:fs";
import { createServer } from "node:https";
import type { Server } from "node:https";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { DEFAULT_LEVEL, PROTOCOL_VERSION, botTuning } from "@kit/sim";
import type { ServerMessage } from "@kit/sim";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { loadTls, tlsPaths } from "../../../tools/tls.ts";
import { attachGame } from "./gameSocket.ts";

const repoRoot = resolve(import.meta.dirname, "../../..");
let server: Server;
let stop: () => void;

beforeEach(async () => {
  server = createServer(loadTls(repoRoot));
  stop = attachGame(server);
  await new Promise<void>((done) => server.listen(0, "localhost", done));
});

afterEach(async () => {
  stop();
  await new Promise((done) => server.close(done));
});

async function connect(query = "") {
  const url = `wss://localhost:${(server.address() as AddressInfo).port}/ws${query}`;
  const socket = new WebSocket(url, { ca: readFileSync(tlsPaths(repoRoot).rootCa) });
  const received: ServerMessage[] = [];
  socket.on("message", (data) => received.push(JSON.parse(data.toString()) as ServerMessage));
  await new Promise((done, fail) => socket.once("open", done).once("error", fail));
  return {
    socket,
    received,
    send: (message: unknown) => socket.send(JSON.stringify(message)),
    last: () => received.findLast((message) => message.type === "snapshot"),
  };
}

it("runs a match for two clients over a secure WebSocket", async () => {
  const [a, b] = [await connect(), await connect()];
  a.send({ type: "join", version: PROTOCOL_VERSION });
  b.send({ type: "join", version: PROTOCOL_VERSION });
  await vi.waitFor(() => {
    expect(a.last()?.others).toHaveLength(1);
    expect(b.last()?.others).toHaveLength(1);
  });

  const start = a.last()!.you;
  const input = { moveRight: 0, moveForward: 1, yaw: start.yaw, pitch: 0, jump: false, fire: false, reload: false, run: false, crouch: false, viewTick: 0 };
  for (let sequence = 1; sequence <= 10; sequence += 1) a.send({ type: "input", input: { ...input, sequence } });
  await vi.waitFor(() => {
    expect(a.last()?.acknowledged).toBe(10);
    const seen = b.last()?.others[0];
    expect(Math.hypot(seen!.x - start.x, seen!.z - start.z)).toBeGreaterThan(0.2);
  });

  b.socket.close();
  await vi.waitFor(() => expect(a.last()?.others).toHaveLength(0));
});

it("sends about 30 snapshots each second", async () => {
  const client = await connect();
  client.send({ type: "join", version: PROTOCOL_VERSION });
  await vi.waitFor(() => expect(client.last()).toBeDefined());
  const first = client.last()!.tick;
  const time = performance.now();
  await vi.waitFor(() => expect(client.last()!.tick).toBeGreaterThanOrEqual(first + 30), { timeout: 2000 });
  const rate = (client.last()!.tick - first) / ((performance.now() - time) / 1000);
  expect(rate).toBeGreaterThan(50);
  expect(rate).toBeLessThan(70);
  const ticks = client.received.filter((message) => message.type === "snapshot").map((message) => message.tick);
  expect(new Set(ticks.slice(1).map((tick, index) => tick - ticks[index]!))).toEqual(new Set([2]));
});

it("closes a connection that sends bad data or too much data", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  for (const data of ["{bad", "x".repeat(5000)]) {
    const client = await connect();
    client.socket.on("error", () => {});
    const closed = new Promise((done) => client.socket.once("close", done));
    client.socket.send(data);
    await closed;
  }
  const healthy = await connect();
  healthy.send({ type: "join", version: PROTOCOL_VERSION });
  await vi.waitFor(() => expect(healthy.last()).toBeDefined());
});

it("starts the default level and refuses an unknown level", async () => {
  const plain = await connect();
  plain.send({ type: "join", version: PROTOCOL_VERSION });
  await vi.waitFor(() => expect(plain.received.find((message) => message.type === "welcome")).toMatchObject({ level: DEFAULT_LEVEL }));

  const lost = await connect("?level=nowhere");
  const closed = new Promise((done) => lost.socket.once("close", done));
  await closed;
  expect(lost.received).toEqual([{ type: "refused", reason: "badMessage" }]);
});

it("runs the mission mode with enemies apart from the free mode, and refuses an unknown mode", async () => {
  const free = await connect("?level=start");
  const mission = await connect("?level=start&mode=mission");
  for (const client of [free, mission]) client.send({ type: "join", version: PROTOCOL_VERSION });
  await vi.waitFor(() => {
    expect(mission.last()?.others.length).toBe(2);
    expect(mission.last()!.others.every((other) => other.bot)).toBe(true);
    expect(free.last()?.others).toHaveLength(0);
  });

  const lost = await connect("?level=start&mode=nothing");
  const closed = new Promise((done) => lost.socket.once("close", done));
  await closed;
  expect(lost.received).toEqual([{ type: "refused", reason: "badMessage" }]);
});

it("runs one mission match for each difficulty, and refuses an unknown difficulty", async () => {
  const easy = await connect("?level=start&mode=mission&difficulty=easy");
  const hard = await connect("?level=start&mode=mission&difficulty=hard");
  for (const client of [easy, hard]) client.send({ type: "join", version: PROTOCOL_VERSION });
  await vi.waitFor(() => {
    expect(easy.last()!.others.every((other) => other.health === botTuning("easy").health)).toBe(true);
    // Hard has no own health: the guards have the health of their character.
    expect(hard.last()!.others.every((other) => other.health === 100)).toBe(true);
  });

  const lost = await connect("?level=start&mode=mission&difficulty=nothing");
  const closed = new Promise((done) => lost.socket.once("close", done));
  await closed;
  expect(lost.received).toEqual([{ type: "refused", reason: "badMessage" }]);
});
