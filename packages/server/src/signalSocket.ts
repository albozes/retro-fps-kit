import { randomBytes, randomUUID } from "node:crypto";
import type { Server as WebServer } from "node:http";
import type { Server as SafeServer } from "node:https";
import { WebSocketServer } from "ws";
import type { WebSocket } from "ws";
import { CLOSE, Door, MAX_MESSAGE, newCode, readCode } from "../../signal/src/door.ts";
import type { DoorRole } from "../../signal/src/door.ts";
import settings from "./data.json" with { type: "json" };

/** The room codes on the local network: the same service as the Cloudflare Worker, for games without the internet. */
export function attachSignal(server: WebServer | SafeServer, site?: () => string | undefined): () => void {
  const rooms = new Map<string, Map<WebSocket, DoorRole>>();
  const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE });
  server.on("upgrade", (request, socket, head) => {
    if (new URL(request.url ?? "", "https://localhost").pathname !== settings.signalPath) return;
    sockets.handleUpgrade(request, socket, head, (ws) => sockets.emit("connection", ws, request));
  });
  sockets.on("connection", (socket: WebSocket, request: { url?: string }) => {
    socket.on("error", (error) => console.error(`Room code connection error: ${error.message}`));
    const asked = new URL(request.url ?? "", "https://localhost").searchParams.get("code");
    let code = asked === null ? newCode(randomBytes) : readCode(asked);
    while (asked === null && rooms.has(code!)) code = newCode(randomBytes);
    if (code === undefined) return socket.close(CLOSE.noRoom, "no room");
    const people = rooms.get(code) ?? new Map<WebSocket, DoorRole>();
    const door = new Door(code, () => people, site?.());
    const role: DoorRole = asked === null ? { role: "host" } : { role: "guest", id: randomUUID() };
    const refused = door.refuses(role.role);
    if (refused !== undefined) return socket.close(refused, "refused");
    people.set(socket, role);
    rooms.set(code, people);
    socket.on("message", (data) => door.message(socket, role, data.toString()));
    socket.on("close", () => {
      people.delete(socket);
      door.left(role);
      if (people.size === 0) rooms.delete(code);
    });
    door.entered(socket, role);
  });
  return () => {
    for (const socket of sockets.clients) socket.terminate();
    sockets.close();
  };
}
