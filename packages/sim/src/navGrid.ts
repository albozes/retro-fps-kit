import movement from "@game/data/movement.json" with { type: "json" };
import botData from "@game/data/bots.json" with { type: "json" };
import { boxBounds, coversFromAbove } from "./level.ts";
import type { Level, LevelBox } from "./level.ts";

/**
 * A walk grid for the AI, made from the collision boxes of a level.
 * It uses the body size and the step height of the movement code, so a bot can walk each link.
 * A column of the grid can hold more than one floor (a gallery above a hall).
 */
export interface NavGrid {
  readonly cell: number;
  /** The number of floor nodes. */
  readonly size: number;
  /** Gives the node of the floor under a position, or -1. */
  nodeAt(x: number, y: number, z: number): number;
  /** The position of a node: the center of its cell, on the floor. */
  position(node: number): { x: number; y: number; z: number };
  /** Gives the nodes from `from` to `to`, both included, or `undefined` when no path exists. */
  findPath(from: number, to: number, maxExpanded?: number): number[] | undefined;
  /** Tells if a body can walk on a straight line from one node to the other. */
  canWalkStraight(from: number, to: number): boolean;
  /** The nodes that `node` links to. */
  links(node: number): readonly number[];
  /** The walk distance in meters from each node to `goal`. `Infinity` for a node without a path. One call costs a few milliseconds. */
  distancesTo(goal: number): Float32Array;
  /** The path from a node down the distances of `distancesTo`, both ends included. Empty when the node has no path. */
  follow(from: number, distances: Float32Array): number[];
}

const SKIN = 1e-4;
const DIAGONAL = Math.SQRT2;

function boxesOverlapBody(boxes: readonly LevelBox[], x: number, y: number, z: number): boolean {
  for (const box of boxes) {
    if (y + movement.height > box.min[1] && y + SKIN < box.max[1] && coversFromAbove(box, x, z, movement.halfWidth)) return true;
  }
  return false;
}

/** A sorted binary heap of node numbers by cost. */
class Heap {
  private readonly items: number[] = [];
  private readonly costs: number[] = [];
  get length(): number {
    return this.items.length;
  }
  push(item: number, cost: number): void {
    const { items, costs } = this;
    let index = items.length;
    items.push(item);
    costs.push(cost);
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (costs[parent]! <= cost) break;
      items[index] = items[parent]!;
      costs[index] = costs[parent]!;
      index = parent;
    }
    items[index] = item;
    costs[index] = cost;
  }
  pop(): number {
    const { items, costs } = this;
    const top = items[0]!;
    const lastItem = items.pop()!;
    const lastCost = costs.pop()!;
    if (items.length === 0) return top;
    let index = 0;
    for (;;) {
      const left = index * 2 + 1;
      if (left >= items.length) break;
      const right = left + 1;
      const child = right < items.length && costs[right]! < costs[left]! ? right : left;
      if (costs[child]! >= lastCost) break;
      items[index] = items[child]!;
      costs[index] = costs[child]!;
      index = child;
    }
    items[index] = lastItem;
    costs[index] = lastCost;
    return top;
  }
}

/** A part of a level on the ground (x and z, in meters). A grid of an area keeps the cells of the full level grid. */
export interface NavArea {
  readonly minX: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxZ: number;
}

/** A list of whole numbers that grows. The walk grid of a large level has millions of links. */
class IntList {
  data = new Int32Array(1024);
  length = 0;
  push(value: number): void {
    if (this.length === this.data.length) {
      const larger = new Int32Array(this.data.length * 2);
      larger.set(this.data);
      this.data = larger;
    }
    this.data[this.length++] = value;
  }
  done(): Int32Array {
    return this.data.slice(0, this.length);
  }
}

/**
 * Makes the walk grid of a level, or only of `area`. The grid keeps flat number arrays: the walk grid of a large
 * outdoor level has millions of nodes, and an array for each node took gigabytes (2026-12-20).
 * `shut`: boxes that close a way for now (`objects.ts`). The grid keeps its node numbers, so a bot can change from the shut
 * to the open grid at any time.
 */
export function buildNavGrid(level: Level, area?: NavArea, shut: readonly LevelBox[] = []): NavGrid {
  const cell = botData.navigation.cellMeters;
  const maxDrop = botData.navigation.maxDropMeters;
  let levelMinX = Infinity;
  let levelMinZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const box of level.boxes) {
    const bounds = boxBounds(box);
    levelMinX = Math.min(levelMinX, bounds[0]);
    levelMinZ = Math.min(levelMinZ, bounds[1]);
    maxX = Math.max(maxX, bounds[2]);
    maxZ = Math.max(maxZ, bounds[3]);
  }
  let columns = Math.max(1, Math.ceil((maxX - levelMinX) / cell));
  let rows = Math.max(1, Math.ceil((maxZ - levelMinZ) / cell));
  let minX = levelMinX;
  let minZ = levelMinZ;
  if (area) {
    const within = (value: number, high: number) => Math.min(high, Math.max(0, value));
    const firstColumn = within(Math.floor((area.minX - levelMinX) / cell), columns);
    const firstRow = within(Math.floor((area.minZ - levelMinZ) / cell), rows);
    columns = within(Math.ceil((area.maxX - levelMinX) / cell), columns) - firstColumn;
    rows = within(Math.ceil((area.maxZ - levelMinZ) / cell), rows) - firstRow;
    minX = levelMinX + firstColumn * cell;
    minZ = levelMinZ + firstRow * cell;
  }

  // Boxes in bins of 4 x 4 cells, so a column test reads only the near boxes.
  const binCells = 4;
  const binColumns = Math.ceil(columns / binCells);
  const binRows = Math.ceil(rows / binCells);
  const bins = new Map<number, LevelBox[]>();
  const reach = movement.halfWidth + cell;
  for (const box of level.boxes) {
    const [west, north, east, south] = boxBounds(box);
    const c0 = Math.max(0, Math.floor((west - reach - minX) / cell / binCells));
    const c1 = Math.min(binColumns - 1, Math.floor((east + reach - minX) / cell / binCells));
    const r0 = Math.max(0, Math.floor((north - reach - minZ) / cell / binCells));
    const r1 = Math.min(binRows - 1, Math.floor((south + reach - minZ) / cell / binCells));
    for (let r = r0; r <= r1; r += 1) {
      for (let c = c0; c <= c1; c += 1) {
        const key = r * binColumns + c;
        let list = bins.get(key);
        if (!list) bins.set(key, (list = []));
        list.push(box);
      }
    }
  }
  const noBoxes: LevelBox[] = [];
  const nearBoxes = (column: number, row: number) =>
    bins.get(Math.floor(row / binCells) * binColumns + Math.floor(column / binCells)) ?? noBoxes;

  // Floor nodes: a box top under the body, with room for a standing body. The nodes of one column follow each other,
  // from low to high, and the columns follow each other row by row (`columnStart`).
  const xs: number[] = [];
  const ys: number[] = [];
  const zs: number[] = [];
  const columnStart = new Int32Array(columns * rows + 1);
  const tops: number[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      columnStart[row * columns + column] = xs.length;
      const x = minX + (column + 0.5) * cell;
      const z = minZ + (row + 0.5) * cell;
      const boxes = nearBoxes(column, row);
      tops.length = 0;
      // A floor under any part of the body: the movement code lifts a body onto a step at its edge.
      for (const box of boxes) {
        if (coversFromAbove(box, x, z, movement.halfWidth) && !tops.includes(box.max[1])) tops.push(box.max[1]);
      }
      tops.sort((a, b) => a - b);
      for (const top of tops) {
        if (boxesOverlapBody(boxes, x, top, z)) continue;
        xs.push(x);
        ys.push(top);
        zs.push(z);
      }
    }
  }
  const size = xs.length;
  columnStart[columns * rows] = size;

  const blocked = shut.length > 0 ? xs.map((x, node) => boxesOverlapBody(shut, x, ys[node]!, zs[node]!)) : undefined;

  const columnOf = (node: number) => Math.floor((xs[node]! - minX) / cell);
  const rowOf = (node: number) => Math.floor((zs[node]! - minZ) / cell);

  /** A floor halfway between two columns that makes two steps out of the rise from `y` to `top`. */
  function stepBetween(fromColumn: number, fromRow: number, column: number, row: number, y: number, top: number): boolean {
    const x = minX + ((fromColumn + column) / 2 + 0.5) * cell;
    const z = minZ + ((fromRow + row) / 2 + 0.5) * cell;
    // The bin of a cell holds each box that a body near this cell can touch.
    const boxes = nearBoxes(column, row);
    return boxes.some((box) => {
      const middle = box.max[1];
      if (middle <= y || middle - y > movement.stepHeight || top - middle > movement.stepHeight) return false;
      return coversFromAbove(box, x, z, movement.halfWidth) && !boxesOverlapBody(boxes, x, middle, z);
    });
  }

  /**
   * The node in a column that a body from height `y` in a neighbor column reaches by a step or a drop. A stair tread is
   * narrower than a cell, so the way to the next cell can also be two steps.
   */
  function reachable(fromColumn: number, fromRow: number, column: number, row: number, y: number): number {
    if (column < 0 || row < 0 || column >= columns || row >= rows) return -1;
    const index = row * columns + column;
    let best = -1;
    for (let node = columnStart[index]!; node < columnStart[index + 1]!; node += 1) {
      if (blocked?.[node]) continue;
      const rise = ys[node]! - y;
      if (rise < -maxDrop || rise > movement.stepHeight * 2 || (best >= 0 && ys[node]! <= ys[best]!)) continue;
      if (rise <= movement.stepHeight || stepBetween(fromColumn, fromRow, column, row, y, ys[node]!)) best = node;
    }
    return best;
  }

  // The links of node n are linkTo[linkStart[n]] to linkTo[linkStart[n + 1] - 1].
  const linkStart = new Int32Array(size + 1);
  const linkList = new IntList();
  for (let node = 0; node < size; node += 1) {
    linkStart[node] = linkList.length;
    const column = columnOf(node);
    const row = rowOf(node);
    const y = ys[node]!;
    for (let dr = -1; dr <= 1; dr += 1) {
      for (let dc = -1; dc <= 1; dc += 1) {
        if (dr === 0 && dc === 0) continue;
        const next = reachable(column, row, column + dc, row + dr, y);
        if (next < 0) continue;
        // A diagonal step must not cut a corner: both straight neighbors must be walkable too.
        if (dr !== 0 && dc !== 0 && (reachable(column, row, column + dc, row, y) < 0 || reachable(column, row, column, row + dr, y) < 0)) continue;
        linkList.push(next);
      }
    }
  }
  linkStart[size] = linkList.length;
  const linkTo = linkList.done();
  /** The walk length of a link: one cell, or the diagonal of a cell. */
  const linkCost = (from: number, to: number) => (xs[from] !== xs[to] && zs[from] !== zs[to] ? DIAGONAL : 1) * cell;

  function nodeAt(x: number, y: number, z: number): number {
    const column = Math.floor((x - minX) / cell);
    const row = Math.floor((z - minZ) / cell);
    if (column < 0 || row < 0 || column >= columns || row >= rows) return -1;
    const index = row * columns + column;
    let best = -1;
    for (let node = columnStart[index]!; node < columnStart[index + 1]!; node += 1) {
      // The floor under the feet: the highest node not more than a step above the feet.
      if (ys[node]! <= y + movement.stepHeight && (best < 0 || ys[node]! > ys[best]!)) best = node;
    }
    return best;
  }

  function canWalkStraight(from: number, to: number): boolean {
    const dx = xs[to]! - xs[from]!;
    const dz = zs[to]! - zs[from]!;
    const steps = Math.ceil(Math.hypot(dx, dz) / (cell * 0.5));
    let y = ys[from]!;
    let column = columnOf(from);
    let row = rowOf(from);
    for (let step = 1; step <= steps; step += 1) {
      const x = xs[from]! + (dx * step) / steps;
      const z = zs[from]! + (dz * step) / steps;
      const nextColumn = Math.floor((x - minX) / cell);
      const nextRow = Math.floor((z - minZ) / cell);
      if (nextColumn === column && nextRow === row) continue;
      // A move to a diagonal cell must also pass the two side cells.
      if (nextColumn !== column && nextRow !== row) {
        if (reachable(column, row, nextColumn, row, y) < 0 || reachable(column, row, column, nextRow, y) < 0) return false;
      }
      const node = reachable(column, row, nextColumn, nextRow, y);
      if (node < 0) return false;
      y = ys[node]!;
      column = nextColumn;
      row = nextRow;
    }
    return true;
  }

  function findPath(from: number, to: number, maxExpanded = botData.navigation.maxExpandedNodes): number[] | undefined {
    if (from < 0 || to < 0) return undefined;
    if (from === to) return [from];
    const cost = new Map<number, number>([[from, 0]]);
    const cameFrom = new Map<number, number>();
    const open = new Heap();
    const guess = (node: number) => Math.hypot(xs[node]! - xs[to]!, ys[node]! - ys[to]!, zs[node]! - zs[to]!);
    open.push(from, guess(from));
    let expanded = 0;
    while (open.length > 0 && expanded < maxExpanded) {
      const node = open.pop();
      if (node === to) {
        const path = [to];
        for (let step = to; step !== from; ) {
          step = cameFrom.get(step)!;
          path.push(step);
        }
        return path.reverse();
      }
      expanded += 1;
      const base = cost.get(node)!;
      for (let index = linkStart[node]!; index < linkStart[node + 1]!; index += 1) {
        const next = linkTo[index]!;
        const total = base + linkCost(node, next);
        if (total >= (cost.get(next) ?? Infinity)) continue;
        cost.set(next, total);
        cameFrom.set(next, node);
        open.push(next, total + guess(next));
      }
    }
    return undefined;
  }

  /** The links in the other direction: a drop goes one way. Made at the first use, in the order of the links. */
  let reverse: { start: Int32Array; from: Int32Array } | undefined;

  function distancesTo(goal: number): Float32Array {
    if (!reverse) {
      const start = new Int32Array(size + 1);
      for (let index = 0; index < linkTo.length; index += 1) start[linkTo[index]! + 1]! += 1;
      for (let node = 0; node < size; node += 1) start[node + 1]! += start[node]!;
      const fill = start.slice(0, size);
      const from = new Int32Array(linkTo.length);
      for (let node = 0; node < size; node += 1) {
        for (let index = linkStart[node]!; index < linkStart[node + 1]!; index += 1) from[fill[linkTo[index]!]!++] = node;
      }
      reverse = { start, from };
    }
    const distances = new Float32Array(xs.length).fill(Infinity);
    if (goal < 0) return distances;
    const done = new Uint8Array(xs.length);
    const open = new Heap();
    distances[goal] = 0;
    open.push(goal, 0);
    while (open.length > 0) {
      const node = open.pop();
      if (done[node]) continue;
      done[node] = 1;
      for (let index = reverse.start[node]!; index < reverse.start[node + 1]!; index += 1) {
        const other = reverse.from[index]!;
        const total = distances[node]! + linkCost(other, node);
        if (total >= distances[other]!) continue;
        distances[other] = total;
        open.push(other, total);
      }
    }
    return distances;
  }

  function follow(from: number, distances: Float32Array): number[] {
    if (from < 0 || !Number.isFinite(distances[from]!)) return [];
    const path = [from];
    for (let node = from; distances[node]! > 0; ) {
      let best = node;
      for (let index = linkStart[node]!; index < linkStart[node + 1]!; index += 1) {
        const next = linkTo[index]!;
        if (distances[next]! < distances[best]!) best = next;
      }
      if (best === node) break;
      path.push(best);
      node = best;
    }
    return path;
  }

  return {
    cell,
    size,
    nodeAt,
    position: (node) => ({ x: xs[node]!, y: ys[node]!, z: zs[node]! }),
    findPath,
    canWalkStraight,
    links: (node) => Array.from(linkTo.subarray(linkStart[node]!, linkStart[node + 1]!)),
    distancesTo,
    follow,
  };
}
