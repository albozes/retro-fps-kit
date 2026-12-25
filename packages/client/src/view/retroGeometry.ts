/**
 * The retro geometry fix of a level scene: the T-junction split (tJunctions.ts), then the layers (layers.ts).
 * The searches run in a Web Worker (retroWorker.ts). The main thread only collects the triangles and applies the results.
 */
import type { Mesh, Object3D } from "three";
import { applyLayers, findLayers } from "./layers.ts";
import type { RetroJob } from "./retroWorker.ts";
import { findTJunctions, gatherSurfaces, splitAtJunctions } from "./tJunctions.ts";
import type { TJunction } from "./tJunctions.ts";

export interface RetroGeometryResult {
  /** The points that went into an edge, and the triangles that their split added. */
  readonly seams: number;
  readonly seamTriangles: number;
  /** Triangles with a layer number above 0. */
  readonly layers: number;
  /** Milliseconds on the main thread (collect and apply), and in all (with the wait for the worker). */
  readonly mainMs: number;
  readonly totalMs: number;
}

let worker: Worker | undefined;
let nextId = 0;
const waiting = new Map<number, { resolve: (result: unknown) => void; reject: (error: Error) => void }>();

function search(kind: "seams", positions: Float64Array, triangles: Uint32Array): Promise<TJunction[]>;
function search(kind: "layers", positions: Float64Array, triangles: Uint32Array): Promise<Uint8Array>;
function search(kind: RetroJob["kind"], positions: Float64Array, triangles: Uint32Array): Promise<unknown> {
  // Unit tests run in Node, without workers.
  if (typeof Worker === "undefined") return Promise.resolve(kind === "seams" ? findTJunctions(positions, triangles) : findLayers(positions, triangles));
  if (!worker) {
    worker = new Worker(new URL("./retroWorker.ts", import.meta.url), { type: "module" });
    worker.addEventListener("message", (event: MessageEvent<{ id: number; result?: unknown; error?: string }>) => {
      const job = waiting.get(event.data.id);
      waiting.delete(event.data.id);
      if (event.data.error !== undefined) job?.reject(new Error(`The retro geometry worker failed: ${event.data.error}`));
      else job?.resolve(event.data.result);
    });
    worker.addEventListener("error", (event) => {
      for (const job of waiting.values()) job.reject(new Error(`The retro geometry worker failed: ${event.message}`));
      waiting.clear();
    });
  }
  const id = (nextId += 1);
  const job: RetroJob = { id, kind, positions, triangles };
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    worker!.postMessage(job);
  });
}

/** Fixes the geometry of a level scene for retro mode. `only` limits the fix to these meshes of the scene. */
export async function fixRetroGeometry(scene: Object3D, only?: readonly Mesh[]): Promise<RetroGeometryResult> {
  const start = performance.now();
  let main = 0;
  const timed = <T>(work: () => T): T => {
    const begin = performance.now();
    const result = work();
    main += performance.now() - begin;
    return result;
  };
  const before = timed(() => gatherSurfaces(scene, only));
  const found = await search("seams", before.positions, before.triangles);
  const closed = timed(() => splitAtJunctions(scene, before, found));
  const after = timed(() => gatherSurfaces(scene, only));
  const layers = await search("layers", after.positions, after.triangles);
  const lifted = timed(() => applyLayers(scene, after, layers));
  return {
    seams: closed.junctions,
    seamTriangles: closed.addedTriangles,
    layers: lifted.lifted,
    mainMs: Math.round(main),
    totalMs: Math.round(performance.now() - start),
  };
}
