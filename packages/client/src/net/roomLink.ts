// The ways into a room: `hostRoom` runs it in this browser, `joinRoom` goes to the browser of the host.
import type { ClientMessage, MatchFlags, ServerMessage, Transport } from "@kit/sim";
import type { ToGuest, ToHost } from "../../../signal/src/door.ts";
import network from "@game/data/view/network.json" with { type: "json" };
import { openPeer } from "./peer.ts";
import type { Peer } from "./peer.ts";
import { relayPass } from "./relay.ts";
import type { RelayPass } from "./relay.ts";
import type { RoomReply, RoomRequest, RoomStart } from "./roomWorker.ts";
import { openSignal } from "./signal.ts";
import type { RoomEnd, SignalSocket } from "./signal.ts";

export interface RoomLink {
  readonly transport: Transport<ClientMessage, ServerMessage>;
}

export interface LinkListener {
  /** Host only: the room is open under this code. A lost code service brings a new code. */
  onCode?(code: string, site?: string): void;
  /** Guest: the way to the host is open. Host: at once. */
  onOpen(): void;
  onEnd(reason: RoomEnd): void;
  /** Host only: new friends cannot come in now, but the match goes on. */
  onDoorClosed?(): void;
}

const HOST = "host";
const RETRY_MILLISECONDS = 4000;

/**
 * `teamMode`: the sim mode of a team mission, only for tests. `hidden`: the menu said that the address stays hidden, so
 * each connection goes through the relay or does not start. Without `hidden`, the relay still comes first: a player can
 * click before the menu knows the relay, and a direct side often cannot reach a side behind the relay. `flags`: the
 * debug launch flags of the rules, as in a match without a room.
 */
export function hostRoom(listener: LinkListener, teamMode?: string, hidden = false, flags: MatchFlags = {}): RoomLink {
  const worker = new Worker(new URL("./roomWorker.ts", import.meta.url), { type: "module", name: JSON.stringify({ teamMode, flags } satisfies RoomStart) });
  const post = (request: RoomRequest) => worker.postMessage(request);
  const guests = new Map<string, Peer>();
  const listeners: ((message: ServerMessage) => void)[] = [];
  const closers: (() => void)[] = [];
  let closed = false;
  let signal: SignalSocket | undefined;
  /** The relay pass of the host. A long evening needs a new one: a pass has an end. */
  let pass: { readonly at: number; readonly value: Promise<RelayPass | undefined> } | undefined;

  function ownPass(): Promise<RelayPass | undefined> {
    if (!pass || performance.now() - pass.at > network.relayRenewSeconds * 1000) {
      const value = relayPass();
      const fresh = { at: performance.now(), value };
      pass = fresh;
      // A failed try must not block the next guest.
      void value.then((servers) => servers === undefined && pass === fresh && (pass = undefined));
    }
    return pass.value;
  }

  function close(): void {
    if (closed) return;
    closed = true;
    signal?.close();
    for (const guest of guests.values()) guest.close();
    guests.clear();
    worker.terminate();
  }

  function drop(id: string): void {
    const peer = guests.get(id);
    if (!peer) return;
    guests.delete(id);
    peer.close();
    post({ kind: "leave", who: id });
  }

  async function invite(id: string): Promise<void> {
    const servers = await ownPass();
    // The guest hears nothing and gets the message that the devices cannot reach each other.
    if (closed || (hidden && !servers)) return;
    let entered = false;
    const peer = openPeer(true, {
      onSignal: (data) => signal?.send({ to: id, data }),
      onOpen() {
        entered = true;
        post({ kind: "enter", who: id });
      },
      onMessage(text) {
        // The room checks the message. Text that is not JSON is a bad message too.
        let data: unknown;
        try {
          data = JSON.parse(text);
        } catch {
          data = undefined;
        }
        post({ kind: "message", who: id, data });
      },
      onEnd: () => drop(id),
    }, servers);
    guests.set(id, peer);
    setTimeout(() => !entered && drop(id), network.joinSeconds * 1000);
  }

  function openDoor(): void {
    signal = openSignal(
      undefined,
      (message: ToHost) => {
        if (message.type === "open") listener.onCode?.(message.code, message.site);
        else if (message.type === "guest") void invite(message.from);
        else if (message.type === "signal") guests.get(message.from)?.signal(message.data);
        // "gone": a guest leaves the door when the direct way is open. The way itself tells when the guest leaves.
      },
      () => {
        listener.onDoorClosed?.();
        setTimeout(() => !closed && openDoor(), RETRY_MILLISECONDS);
      },
    );
  }

  worker.addEventListener("message", ({ data: reply }: MessageEvent<RoomReply>) => {
    if (closed) return;
    if (reply.kind === "error") {
      console.error(`The room stopped with a fault: ${reply.text}`);
      close();
      for (const tell of closers) tell();
      return listener.onEnd("lost");
    }
    if (reply.who === HOST) {
      if (reply.kind === "message") for (const tell of listeners) tell(reply.data as ServerMessage);
      return;
    }
    if (reply.kind === "wire") guests.get(reply.who)?.send(reply.data);
    // The refusal is still on its way. The guest leaves when it arrives.
    else setTimeout(() => drop(reply.who), 1000);
  });
  worker.addEventListener("error", (event) => {
    if (closed) return;
    console.error(`The room did not start: ${event.message}`);
    close();
    listener.onEnd("lost");
  });
  post({ kind: "enter", who: HOST });
  openDoor();
  queueMicrotask(() => !closed && listener.onOpen());
  return {
    transport: {
      send: (data) => !closed && post({ kind: "message", who: HOST, data }),
      close,
      onMessage: (tell) => void listeners.push(tell),
      onClose: (tell) => void closers.push(tell),
    },
  };
}

/** `hidden`: see `hostRoom`. */
export function joinRoom(code: string, listener: LinkListener, hidden = false): RoomLink {
  const listeners: ((message: ServerMessage) => void)[] = [];
  const closers: (() => void)[] = [];
  let open = false;
  let closed = false;
  let peer: Peer | undefined;
  let signal: SignalSocket | undefined;

  function end(reason?: RoomEnd): void {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    signal?.close();
    peer?.close();
    if (reason === undefined) return;
    for (const tell of closers) tell();
    listener.onEnd(reason);
  }

  function knock(pass?: RelayPass): void {
    const way = openPeer(false, {
      onSignal: (data) => signal?.send({ data }),
      onOpen() {
        open = true;
        clearTimeout(timer);
        // The code service has done its work.
        signal?.close();
        listener.onOpen();
      },
      onMessage(text) {
        const message = JSON.parse(text) as ServerMessage;
        if (message.type === "refused") return end(message.reason);
        for (const tell of listeners) tell(message);
      },
      onEnd: () => end(open ? "hostLeft" : "noPath"),
    }, pass);
    peer = way;
    signal = openSignal(
      code,
      (message: ToGuest) => way.signal(message.data),
      (reason) => !open && end(reason),
    );
  }

  const timer = setTimeout(() => end("noPath"), network.joinSeconds * 1000);
  void relayPass().then((pass) => {
    if (closed) return;
    if (pass || !hidden) knock(pass);
    else end("noService");
  });
  return {
    transport: {
      send: (message) => peer?.send(JSON.stringify(message)),
      close: () => end(),
      onMessage: (tell) => void listeners.push(tell),
      onClose: (tell) => void closers.push(tell),
    },
  };
}
