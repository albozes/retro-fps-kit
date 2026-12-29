// Single player: the game rules (`sim`) run here, in a Web Worker of the browser. No game server is necessary.
// The match host is the same code that the Node server runs (packages/server/src/gameSocket.ts).
import { createMatchHost, getLevel } from "@kit/sim";
import type { MatchFlags, ServerMessage } from "@kit/sim";

/** The messages from the page to this worker. `open` comes first, one time. */
export type LocalRequest =
  | {
      readonly kind: "open";
      readonly level: string;
      readonly mode: string;
      readonly difficulty: string;
      readonly loopMilliseconds: number;
      /** The debug launch flags of the rule modules. */
      readonly flags: MatchFlags;
    }
  | { readonly kind: "message"; readonly data: unknown }
  /** `true` stops the time of the match (pause sheet, front screens, loading screen). */
  | { readonly kind: "hold"; readonly held: boolean };

/** The messages from this worker to the page. */
export type LocalReply = { readonly kind: "message"; readonly data: ServerMessage } | { readonly kind: "error"; readonly text: string };

const post = (reply: LocalReply) => self.postMessage(reply);
let toHost: ((message: unknown) => void) | undefined;
let held = false;

function open(request: Extract<LocalRequest, { kind: "open" }>): void {
  const host = createMatchHost(getLevel(request.level), request.mode, request.difficulty, request.flags);
  host.connect({
    send: (data) => post({ kind: "message", data }),
    // The page stops this worker when the match ends.
    close: () => {},
    onMessage: (listener) => void (toHost = listener),
    onClose: () => {},
  });
  let last = performance.now();
  setInterval(() => {
    const now = performance.now();
    // A held match gets no time. A browser that slept does not run a long jump of the match.
    if (!held) host.advance(Math.min(0.25, (now - last) / 1000));
    last = now;
  }, request.loopMilliseconds);
}

self.addEventListener("message", (event: MessageEvent<LocalRequest>) => {
  const request = event.data;
  try {
    if (request.kind === "open") open(request);
    else if (request.kind === "hold") held = request.held;
    else toHost?.(request.data);
  } catch (error) {
    post({ kind: "error", text: error instanceof Error ? error.message : String(error) });
  }
});
