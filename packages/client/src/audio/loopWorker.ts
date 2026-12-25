// Runs the loop search off the main thread, so the menu does not stop while a track loads.
import { findLoop, loopAt } from "./loopPoints.ts";
import type { LoopPoints, LoopSettings } from "./loopPoints.ts";

export interface LoopRequest {
  readonly id: number;
  readonly mono: Float32Array;
  readonly sampleRate: number;
  readonly settings: LoopSettings;
  /** Loop points set by ear in `game/data/view/music.json`. Without them, the search runs. */
  readonly manual?: { readonly startSeconds: number; readonly endSeconds: number };
}

export type LoopReply = { readonly id: number; readonly loop: LoopPoints } | { readonly id: number; readonly error: string };

self.addEventListener("message", (event: MessageEvent<LoopRequest>) => {
  const { id, mono, sampleRate, settings, manual } = event.data;
  let reply: LoopReply;
  try {
    const loop = manual
      ? loopAt(mono, sampleRate, manual.startSeconds, manual.endSeconds, settings)
      : findLoop(mono, sampleRate, settings);
    reply = { id, loop };
  } catch (error) {
    reply = { id, error: error instanceof Error ? error.message : String(error) };
  }
  self.postMessage(reply);
});
