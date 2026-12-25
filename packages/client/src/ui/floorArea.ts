import { buildNavGrid } from "@kit/sim";
import type { Level } from "@kit/sim";

/** The bits of `FloorArea.ends`: the floor of the cell ends on this side (a wall or a ledge). */
export const END_WEST = 1;
export const END_EAST = 2;
export const END_NORTH = 4;
export const END_SOUTH = 8;

/** The floor cells of a square area of a level, as flat arrays: the centers of the cells and their open sides. */
export interface FloorArea {
  readonly cell: number;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly z: Float32Array;
  readonly ends: Uint8Array;
}

/**
 * The floor of the mini-map in the square of `half` meters around `center`: the walk grid of the sim in that area,
 * only the cells that a body reaches from the center, a spawn or a guard place in the area. Box tops and roofs are
 * not in it. The cells are cells of the full walk grid, so the areas of one level fit together.
 */
export function floorArea(level: Level, center: { readonly x: number; readonly y: number; readonly z: number }, half: number): FloorArea {
  const nav = buildNavGrid(level, { minX: center.x - half, minZ: center.z - half, maxX: center.x + half, maxZ: center.z + half });
  const places = [[center.x, center.y, center.z], ...level.spawns.map(({ position }) => position), ...(level.enemies ?? []).map(({ position }) => position)];
  const reached = new Uint8Array(nav.size);
  const queue: number[] = [];
  for (const [x, y, z] of places) {
    const node = nav.nodeAt(x!, y! + 0.1, z!);
    if (node >= 0 && !reached[node]) {
      reached[node] = 1;
      queue.push(node);
    }
  }
  for (let index = 0; index < queue.length; index += 1) {
    for (const next of nav.links(queue[index]!)) {
      if (reached[next]) continue;
      reached[next] = 1;
      queue.push(next);
    }
  }
  const count = queue.length;
  const area = { cell: nav.cell, x: new Float32Array(count), y: new Float32Array(count), z: new Float32Array(count), ends: new Uint8Array(count) };
  queue.forEach((node, index) => {
    const place = nav.position(node);
    let ends = END_WEST | END_EAST | END_NORTH | END_SOUTH;
    for (const next of nav.links(node)) {
      const other = nav.position(next);
      const dx = Math.round((other.x - place.x) / nav.cell);
      const dz = Math.round((other.z - place.z) / nav.cell);
      if (dz === 0 && dx === -1) ends &= ~END_WEST;
      if (dz === 0 && dx === 1) ends &= ~END_EAST;
      if (dx === 0 && dz === -1) ends &= ~END_NORTH;
      if (dx === 0 && dz === 1) ends &= ~END_SOUTH;
    }
    area.x[index] = place.x;
    area.y[index] = place.y;
    area.z[index] = place.z;
    area.ends[index] = ends;
  });
  return area;
}
