// The connection to the room code service: Cloudflare for the public game, the game server on a local network.
import { CLOSE } from "../../../signal/src/door.ts";
import { RELEASE_BUILD } from "../build.ts";
import network from "@game/data/view/network.json" with { type: "json" };

/** Why a room ended or did not open. */
export type RoomEnd = "noRoom" | "full" | "hostLeft" | "noService" | "noPath" | "lost" | "version" | "badMessage";

/** A release build needs the address of the code service (`signalUrl` in network.json). Without it, it has no multiplayer. */
export const ROOMS_AVAILABLE = !RELEASE_BUILD || network.signalUrl !== "";

export interface SignalSocket {
  send(message: unknown): void;
  close(): void;
}

/** Opens the service: without a code it makes a room, with a code it goes to the door of that room. */
export function openSignal(code: string | undefined, onMessage: (message: never) => void, onEnd: (reason: RoomEnd) => void): SignalSocket {
  const base = RELEASE_BUILD ? network.signalUrl : `wss://${location.host}${network.signalPath}`;
  const socket = new WebSocket(code === undefined ? base : `${base}?code=${encodeURIComponent(code)}`);
  let closed = false;
  // A silent connection dies in some networks.
  const ping = setInterval(() => socket.readyState === WebSocket.OPEN && socket.send("ping"), 30_000);
  socket.addEventListener("message", ({ data }) => {
    if (!closed && data !== "pong") onMessage(JSON.parse(String(data)) as never);
  });
  socket.addEventListener("close", (event) => {
    clearInterval(ping);
    if (closed) return;
    closed = true;
    const reasons: Partial<Record<number, RoomEnd>> = { [CLOSE.noRoom]: "noRoom", [CLOSE.full]: "full", [CLOSE.hostLeft]: "hostLeft" };
    onEnd(reasons[event.code] ?? "noService");
  });
  return {
    send: (message) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
    },
    close() {
      closed = true;
      clearInterval(ping);
      socket.close();
    },
  };
}
