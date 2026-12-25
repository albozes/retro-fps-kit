// The searches of the retro geometry fix (view/retroGeometry.ts), away from the main thread. In the main thread they took
// 2 to 7 seconds for a large level, and the game lost its server connection (2026-12-17).
import { findLayers } from "./layers.ts";
import { findTJunctions } from "./tJunctions.ts";

export interface RetroJob {
  readonly id: number;
  readonly kind: "seams" | "layers";
  readonly positions: Float64Array;
  readonly triangles: Uint32Array;
}

self.addEventListener("message", (event: MessageEvent<RetroJob>) => {
  const { id, kind, positions, triangles } = event.data;
  try {
    const result = kind === "seams" ? findTJunctions(positions, triangles) : findLayers(positions, triangles);
    self.postMessage({ id, result });
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
});
