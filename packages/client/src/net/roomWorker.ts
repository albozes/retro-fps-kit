// The room runs here, in a Web Worker in the browser of the host. It is the authority for the match: the page of the
// host and the browsers of the guests only send inputs. A worker keeps its pace when the tab of the host is hidden.
import { createRoom } from "@kit/sim";
import type { MatchFlags } from "@kit/sim";
import { packText } from "./packText.ts";

export interface RoomStart {
  readonly teamMode?: string | undefined;
  readonly flags: MatchFlags;
}
/** `who`: "host" for the own page, or the id of a guest. */
export type RoomRequest = { readonly kind: "enter" | "leave"; readonly who: string } | { readonly kind: "message"; readonly who: string; readonly data: unknown };
/** `message` goes to the page of the host. `wire` is ready for the connection to a guest. */
export type RoomReply = { readonly kind: "message"; readonly who: string; readonly data: unknown } | { readonly kind: "wire"; readonly who: string; readonly data: string | Uint8Array<ArrayBuffer> } | { readonly kind: "close"; readonly who: string } | { readonly kind: "error"; readonly text: string };

const LOOP_MILLISECONDS = 4;
const post = (reply: RoomReply) => self.postMessage(reply);
/** The name of the worker has the debug launch flags of the host: the mode of a team mission (`mode=`) and the flags of the rules. */
const { teamMode, flags } = JSON.parse(self.name) as RoomStart;
const room = createRoom(teamMode, flags);
const people = new Map<string, { deliver(message: unknown): void; leave(): void }>();

function guard(task: () => void): void {
  try {
    task();
  } catch (error) {
    post({ kind: "error", text: error instanceof Error ? error.message : String(error) });
  }
}

self.addEventListener("message", ({ data: request }: MessageEvent<RoomRequest>) => {
  guard(() => {
    if (request.kind === "message") return people.get(request.who)?.deliver(request.data);
    if (request.kind === "leave") {
      const person = people.get(request.who);
      people.delete(request.who);
      return person?.leave();
    }
    const person = { deliver: (_: unknown) => {}, leave: () => {} };
    people.set(request.who, person);
    room.connect({
      send: (data) => post(request.who === "host" ? { kind: "message", who: request.who, data } : { kind: "wire", who: request.who, data: packText(JSON.stringify(data)) }),
      close: () => post({ kind: "close", who: request.who }),
      onMessage: (listener) => void (person.deliver = listener),
      onClose: (listener) => void (person.leave = listener),
    });
  });
});

let last = performance.now();
setInterval(() => {
  const now = performance.now();
  // A computer that slept does not run a long jump of the match.
  guard(() => room.advance(Math.min(0.25, (now - last) / 1000)));
  last = now;
}, LOOP_MILLISECONDS);
