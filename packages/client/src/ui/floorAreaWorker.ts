// The floor of the mini-map is made here, in a Web Worker, so a new area does not stop the game for a frame.
import { getLevel } from "@kit/sim";
import { floorArea } from "./floorArea.ts";
import type { FloorArea } from "./floorArea.ts";

export interface FloorAreaJob {
  readonly id: number;
  readonly level: string;
  readonly center: { readonly x: number; readonly y: number; readonly z: number };
  readonly half: number;
}

export type FloorAreaReply = { readonly id: number; readonly area: FloorArea } | { readonly id: number; readonly error: string };

self.addEventListener("message", (event: MessageEvent<FloorAreaJob>) => {
  const { id, level, center, half } = event.data;
  try {
    const area = floorArea(getLevel(level), center, half);
    const reply: FloorAreaReply = { id, area };
    self.postMessage(reply, { transfer: [area.x.buffer, area.y.buffer, area.z.buffer, area.ends.buffer] });
  } catch (error) {
    const reply: FloorAreaReply = { id, error: error instanceof Error ? error.message : String(error) };
    self.postMessage(reply);
  }
});
