import { createServer } from "node:https";
import type { Server } from "node:https";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { loadTls } from "../../../tools/tls.ts";
import { CLOSE, CODE_LENGTH, newCode, readCode } from "../../signal/src/door.ts";
import { attachGame } from "./gameSocket.ts";

let server: Server;
let stop: () => void;
let base = "";
beforeAll(async () => {
  server = createServer(loadTls(resolve(import.meta.dirname, "../../..")));
  stop = attachGame(server);
  await new Promise<void>((done) => server.listen(0, "localhost", done));
  base = `wss://localhost:${(server.address() as { port: number }).port}/signal`;
});
afterAll(() => {
  stop();
  server.close();
});

function open(code?: string) {
  const socket = new WebSocket(code === undefined ? base : `${base}?code=${code}`, { rejectUnauthorized: false });
  const got: Record<string, unknown>[] = [];
  let closed: number | undefined;
  socket.on("message", (data) => got.push(JSON.parse(data.toString()) as Record<string, unknown>));
  socket.on("close", (reason) => (closed = reason));
  return { got, socket, closed: () => closed };
}

describe("room codes", () => {
  it("makes codes that people can read, and reads them as people type them", () => {
    const code = newCode((count) => crypto.getRandomValues(new Uint8Array(count)));
    expect(code).toHaveLength(CODE_LENGTH);
    expect(readCode(` ${code.slice(0, 2).toLowerCase()} ${code.slice(2)}`)).toBe(code);
    expect(readCode("O0I1L")).toBeUndefined();
  });

  it("introduces a guest to the host, and tells the guest when the host leaves", async () => {
    const host = open();
    await expect.poll(() => host.got[0]?.["type"]).toBe("open");
    const guest = open(String(host.got[0]!["code"]));
    await expect.poll(() => host.got[1]?.["type"]).toBe("guest");
    const id = host.got[1]!["from"];
    host.socket.send(JSON.stringify({ to: id, data: "hello" }));
    await expect.poll(() => guest.got).toEqual([{ type: "signal", data: "hello" }]);
    guest.socket.send(JSON.stringify({ data: "hi" }));
    await expect.poll(() => host.got[2]).toEqual({ type: "signal", from: id, data: "hi" });
    host.socket.close();
    await expect.poll(() => guest.closed()).toBe(CLOSE.hostLeft);
  });

  it("refuses a code without a room", async () => {
    const guest = open("ABCDE");
    await expect.poll(() => guest.closed()).toBe(CLOSE.noRoom);
  });
});
