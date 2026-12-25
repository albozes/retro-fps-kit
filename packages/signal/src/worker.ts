// The code service of multiplayer on Cloudflare (free plan): one Durable Object for each room code.
// It sleeps between messages (WebSocket Hibernation), so an open room costs almost nothing.
// It needs a wrangler.jsonc with the bindings of `Env` below.
import { DurableObject } from "cloudflare:workers";
import { CLOSE, Door, newCode, readCode } from "./door.ts";
import type { DoorRole } from "./door.ts";
import { RelayKeeper, emptyMemory, relayRules } from "./relay.ts";
import type { RelayMemory, RelaySecrets } from "./relay.ts";

interface Env extends RelaySecrets {
  readonly RELAY: DurableObjectNamespace<RelayDesk>;
  /** Passes for one internet address in a minute. */
  readonly RELAY_LIMIT: RateLimit;
  readonly ROOMS: DurableObjectNamespace<RoomDoor>;
  /** The web addresses that may use this service, with a comma between them. */
  readonly ORIGINS: string;
}

export class RoomDoor extends DurableObject<Env> {
  constructor(state: DurableObjectState, env: Env) {
    super(state, env);
    state.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  private door(code: string, without?: WebSocket): Door<WebSocket> {
    return new Door(code, () =>
      this.ctx
        .getWebSockets()
        .filter((socket) => socket !== without && socket.readyState === WebSocket.OPEN)
        .map((socket) => [socket, (socket.deserializeAttachment() as { role: DoorRole }).role] as const),
    );
  }

  override fetch(request: Request): Response {
    const url = new URL(request.url);
    const code = url.searchParams.get("code")!;
    const isHost = url.searchParams.get("role") === "host";
    const door = this.door(code);
    const refused = door.refuses(isHost ? "host" : "guest");
    const { 0: client, 1: server } = new WebSocketPair();
    if (refused !== undefined) {
      // A browser cannot read the status of a refused socket. It can read a close code.
      server.accept();
      server.close(refused, "refused");
      return new Response(null, { status: 101, webSocket: client });
    }
    const role: DoorRole = isHost ? { role: "host" } : { role: "guest", id: crypto.randomUUID() };
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ role, code });
    door.entered(server, role);
    return new Response(null, { status: 101, webSocket: client });
  }

  override webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): void {
    const { role, code } = socket.deserializeAttachment() as { role: DoorRole; code: string };
    this.door(code).message(socket, role, message);
  }

  override webSocketClose(socket: WebSocket): void {
    const { role, code } = socket.deserializeAttachment() as { role: DoorRole; code: string };
    this.door(code, socket).left(role);
  }
}

/** One desk for all relay passes, so one place counts the traffic. */
export class RelayDesk extends DurableObject<Env> {
  private readonly keeper = new RelayKeeper(
    this.env,
    { read: async () => (await this.ctx.storage.get<RelayMemory>("memory")) ?? emptyMemory, write: (memory) => this.ctx.storage.put("memory", memory) },
    (url, init) => fetch(url, init),
  );

  isOpen(): Promise<boolean> {
    return this.keeper.isOpen();
  }

  async pass(): Promise<string | undefined> {
    const servers = await this.keeper.pass();
    if (servers === undefined) return undefined;
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + relayRules.checkSeconds * 1000);
    return JSON.stringify({ iceServers: servers });
  }

  /** While passes are open, the traffic check runs again and again. */
  override async alarm(): Promise<void> {
    await this.keeper.check();
    if (await this.keeper.busy()) await this.ctx.storage.setAlarm(Date.now() + relayRules.checkSeconds * 1000);
  }
}

/** GET: can a player get a relay pass now? POST: a pass. */
async function relay(request: Request, env: Env, origin: string): Promise<Response> {
  const headers = { "Access-Control-Allow-Origin": origin, "Cache-Control": "no-store", "Content-Type": "application/json", Vary: "Origin" };
  const desk = env.RELAY.get(env.RELAY.idFromName("desk"));
  try {
    if (request.method === "GET") return new Response(JSON.stringify({ open: await desk.isOpen() }), { headers });
    if (request.method !== "POST") return new Response(null, { status: 405, headers });
    const { success } = await env.RELAY_LIMIT.limit({ key: request.headers.get("CF-Connecting-IP") ?? "" });
    if (!success) return new Response("{}", { status: 429, headers });
    const pass = await desk.pass();
    return new Response(pass ?? "{}", { status: pass === undefined ? 503 : 200, headers });
  } catch (error) {
    console.error("The relay desk failed.", error);
    return new Response("{}", { status: 502, headers });
  }
}

export default {
  fetch(request: Request, env: Env): Response | Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") ?? "";
    if (url.pathname === "/relay") return env.ORIGINS.split(",").includes(origin) ? relay(request, env, origin) : new Response("Wrong origin", { status: 403 });
    if (request.headers.get("Upgrade") !== "websocket") return new Response("Room service", { status: 426 });
    if (!env.ORIGINS.split(",").includes(origin)) return new Response("Wrong origin", { status: 403 });
    if (url.pathname !== "/signal") return new Response("Not found", { status: 404 });
    const asked = url.searchParams.get("code");
    const code = asked === null ? newCode((count) => crypto.getRandomValues(new Uint8Array(count))) : readCode(asked);
    if (code === undefined) {
      const { 0: client, 1: server } = new WebSocketPair();
      server.accept();
      server.close(CLOSE.noRoom, "no room");
      return new Response(null, { status: 101, webSocket: client });
    }
    const inner = new URL(url);
    inner.searchParams.set("code", code);
    inner.searchParams.set("role", asked === null ? "host" : "guest");
    return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(new Request(inner, request));
  },
} satisfies ExportedHandler<Env>;
