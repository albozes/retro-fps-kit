import type { Server as WebServer } from "node:http";
import type { Server as SafeServer } from "node:https";
import { DEFAULT_DIFFICULTY, DEFAULT_LEVEL, DEFAULT_MODE, createMatchHost, getLevel, hasDifficulty, hasLevel, hasMode, launchFlags } from "@kit/sim";
import type { MatchFlags, MatchHost, ServerMessage, Transport } from "@kit/sim";
import { WebSocketServer } from "ws";
import type { RawData, WebSocket } from "ws";
import settings from "./data.json" with { type: "json" };
import { attachSignal } from "./signalSocket.ts";

function toTransport(socket: WebSocket): Transport<ServerMessage, unknown> {
  return {
    send(message) {
      if (socket.readyState !== socket.OPEN) return;
      // A client that does not read its data must not fill the memory of the server.
      if (socket.bufferedAmount > settings.maxBufferedBytes) return socket.terminate();
      socket.send(JSON.stringify(message));
    },
    close: () => socket.close(),
    onMessage(listener) {
      socket.on("message", (data: RawData) => {
        let message: unknown;
        try {
          message = JSON.parse(data.toString());
        } catch {
          message = undefined;
        }
        listener(message);
      });
    },
    onClose: (listener) => void socket.on("close", listener),
  };
}

/**
 * Adds the game to a web server. It gives a function that stops all matches.
 * There is one match for each level, mode and difficulty. The socket address selects them
 * (`/ws?level=<id>&mode=<id>&difficulty=<id>`). Without them, the default level, the free mode (no enemies) and the
 * default difficulty. `site`: the address of the game for other devices.
 */
export function attachGame(server: WebServer | SafeServer, site?: () => string | undefined): () => void {
  const hosts = new Map<string, MatchHost>();
  const hostFor = (level: string, mode: string, difficulty = DEFAULT_DIFFICULTY, flags: MatchFlags = {}) => {
    const key = `${level} ${mode} ${difficulty} ${JSON.stringify(flags)}`;
    let host = hosts.get(key);
    if (!host) {
      host = createMatchHost(getLevel(level), mode, difficulty, flags);
      hosts.set(key, host);
    }
    return host;
  };
  hostFor(DEFAULT_LEVEL, DEFAULT_MODE);
  const sockets = new WebSocketServer({
    noServer: true,
    maxPayload: settings.maxMessageBytes,
  });
  // The room codes have their own socket on this server (signalSocket.ts).
  const stopSignal = attachSignal(server, site);
  server.on("upgrade", (request, socket, head) => {
    const { pathname } = new URL(request.url ?? "", "https://localhost");
    if (pathname === settings.socketPath) sockets.handleUpgrade(request, socket, head, (ws) => sockets.emit("connection", ws, request));
    else if (pathname !== settings.signalPath) socket.destroy();
  });
  const answered = new WeakSet<WebSocket>();

  sockets.on("connection", (socket, request) => {
    answered.add(socket);
    socket.on("pong", () => answered.add(socket));
    // `ws` closes the socket after an error. The close event removes the player.
    socket.on("error", (error) => console.error(`Connection error: ${error.message}`));
    const query = new URL(request.url ?? "", "https://localhost").searchParams;
    const level = query.get("level") ?? DEFAULT_LEVEL;
    const mode = query.get("mode") ?? DEFAULT_MODE;
    const difficulty = query.get("difficulty") ?? DEFAULT_DIFFICULTY;
    const transport = toTransport(socket);
    if (!hasLevel(level) || !hasMode(mode) || !hasDifficulty(difficulty)) {
      transport.send({ type: "refused", reason: "badMessage" });
      return transport.close();
    }
    hostFor(level, mode, difficulty, launchFlags(query)).connect(transport);
  });

  // A device that leaves the network sends no close message. A missing answer to a ping finds it.
  const pings = setInterval(() => {
    for (const socket of sockets.clients) {
      if (!answered.delete(socket)) socket.terminate();
      else socket.ping();
    }
  }, settings.pingSeconds * 1000);

  let last = performance.now();
  const loop = setInterval(() => {
    const now = performance.now();
    for (const host of hosts.values()) host.advance((now - last) / 1000);
    last = now;
  }, settings.loopMilliseconds);

  return () => {
    stopSignal();
    clearInterval(pings);
    clearInterval(loop);
    for (const socket of sockets.clients) socket.terminate();
    sockets.close();
  };
}
