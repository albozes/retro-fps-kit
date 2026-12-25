import type { ClientMessage, MatchFlags, ServerMessage, Transport } from "@kit/sim";
import tuning from "@game/data/view/network.json" with { type: "json" };
import type { LocalReply, LocalRequest } from "./simWorker.ts";

export interface LocalMatchOptions {
  readonly level: string;
  readonly mode: string;
  readonly difficulty: string;
  /** The debug launch flags of the rule modules (`GameModule.flags` in the sim). */
  readonly flags: MatchFlags;
}

/** The transport of a single player match, and the switch that stops the time of the match. */
export interface LocalTransport extends Transport<ClientMessage, ServerMessage> {
  hold(held: boolean): void;
}

/**
 * Starts a single player match in a Web Worker of this browser (net/simWorker.ts) and gives the connection to it.
 * `onError` gets a fault of the worker. The match is then lost: the game rules do not run.
 */
export function openLocalMatch(options: LocalMatchOptions, onError: (message: string) => void): LocalTransport {
  const worker = new Worker(new URL("./simWorker.ts", import.meta.url), { type: "module" });
  const post = (request: LocalRequest) => worker.postMessage(request);
  const listeners: ((message: ServerMessage) => void)[] = [];
  let closed = false;
  let held = false;
  worker.addEventListener("message", (event: MessageEvent<LocalReply>) => {
    if (closed) return;
    if (event.data.kind === "error") return onError(`The game rules stopped with a fault: ${event.data.text}`);
    for (const listener of listeners) listener(event.data.data);
  });
  worker.addEventListener("error", (event) => {
    if (!closed) onError(`The game rules did not start: ${event.message || "the worker file did not load"}`);
  });
  post({ kind: "open", ...options, loopMilliseconds: tuning.localLoopMilliseconds });
  return {
    send: (data) => {
      if (!closed) post({ kind: "message", data });
    },
    close() {
      closed = true;
      worker.terminate();
    },
    onMessage: (listener) => void listeners.push(listener),
    // A local match has no connection that can break.
    onClose: () => {},
    hold(next) {
      if (closed || next === held) return;
      held = next;
      post({ kind: "hold", held });
    },
  };
}
