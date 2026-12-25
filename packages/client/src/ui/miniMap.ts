import { eyePosition, raycastLevel } from "@kit/sim";
import type { Level, PlayerState } from "@kit/sim";
import feedback from "@game/data/view/feedback.json" with { type: "json" };
import { END_EAST, END_NORTH, END_SOUTH, END_WEST, floorArea } from "./floorArea.ts";
import type { FloorArea } from "./floorArea.ts";
import type { FloorAreaJob, FloorAreaReply } from "./floorAreaWorker.ts";
import type { MapSign } from "../module.ts";
import { mapPlace } from "./guardFinderRules.ts";

const { radiusMeters, floorMeters, pixelsPerMeter, fogMeters, looksPerFrame, areaMeters, askAheadMeters } = feedback.miniMap;
/** The map shows the floor this far from the player: the corner of the square map. */
const SHOWN_METERS = radiusMeters * Math.SQRT2 + 1;

interface Point {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** One square of the floor: its place, its key for the fog, its corner on the drawing, and the sides where the floor ends. */
interface Cell {
  readonly place: Point;
  readonly key: string;
  readonly x: number;
  readonly y: number;
  readonly ends: { readonly west: boolean; readonly east: boolean; readonly north: boolean; readonly south: boolean };
}

/** The floor of the area around the player as a drawing: the walk grid of the sim, so the map shows exactly the places to walk. */
interface FloorPlan {
  /** The middle of the area. */
  readonly center: Point;
  /** The size of a cell on the drawing. */
  readonly cell: number;
  /** The cells that a player or a guard can reach. Box tops and roofs are not in it. */
  readonly cells: readonly Cell[];
  readonly minX: number;
  readonly minZ: number;
  readonly image: HTMLCanvasElement;
}

let worker: Worker | undefined;
let nextJob = 0;
const waiting = new Map<number, { resolve(area: FloorArea): void; reject(error: Error): void }>();

/** The floor of the area of `half` meters around `center`, made in a worker (floorAreaWorker.ts). */
function requestArea(level: Level, center: Point, half: number): Promise<FloorArea> {
  // Unit tests run in Node, without workers.
  if (typeof Worker === "undefined") return Promise.resolve(floorArea(level, center, half));
  if (!worker) {
    worker = new Worker(new URL("./floorAreaWorker.ts", import.meta.url), { type: "module" });
    worker.addEventListener("message", (event: MessageEvent<FloorAreaReply>) => {
      const job = waiting.get(event.data.id);
      waiting.delete(event.data.id);
      if ("error" in event.data) job?.reject(new Error(`The mini-map worker failed: ${event.data.error}`));
      else job?.resolve(event.data.area);
    });
    worker.addEventListener("error", (event) => {
      for (const job of waiting.values()) job.reject(new Error(`The mini-map worker failed: ${event.message}`));
      waiting.clear();
    });
  }
  const id = (nextJob += 1);
  const job: FloorAreaJob = { id, level: level.id, center: { x: center.x, y: center.y, z: center.z }, half };
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    worker!.postMessage(job);
  });
}

/** The key of a floor cell for the fog of war. The areas of one level share the cells of one grid. */
const cellKey = (x: number, y: number, z: number, cell: number) => `${Math.floor(x / cell)},${Math.floor(z / cell)},${Math.round(y * 8)}`;

function floorPlan(area: FloorArea, center: Point): FloorPlan {
  const { cell } = area;
  const count = area.x.length;
  let [minX, maxX, minZ, maxZ] = [center.x, center.x, center.z, center.z];
  for (let index = 0; index < count; index += 1) {
    minX = Math.min(minX, area.x[index]!);
    maxX = Math.max(maxX, area.x[index]!);
    minZ = Math.min(minZ, area.z[index]!);
    maxZ = Math.max(maxZ, area.z[index]!);
  }
  const image = document.createElement("canvas");
  image.width = Math.ceil((maxX - minX + cell) * pixelsPerMeter) + 2;
  image.height = Math.ceil((maxZ - minZ + cell) * pixelsPerMeter) + 2;
  const cells: Cell[] = [];
  for (let index = 0; index < count; index += 1) {
    const place = { x: area.x[index]!, y: area.y[index]!, z: area.z[index]! };
    const ends = area.ends[index]!;
    cells.push({
      place,
      key: cellKey(place.x, place.y, place.z, cell),
      x: Math.round((place.x - minX) * pixelsPerMeter),
      y: Math.round((place.z - minZ) * pixelsPerMeter),
      ends: { west: (ends & END_WEST) !== 0, east: (ends & END_EAST) !== 0, north: (ends & END_NORTH) !== 0, south: (ends & END_SOUTH) !== 0 },
    });
  }
  return { center, cell: cell * pixelsPerMeter, cells, minX: minX - cell / 2, minZ: minZ - cell / 2, image };
}

/**
 * The floor around the own player, with the view direction up. It draws on one canvas of the HUD.
 * A fog covers the floor that the player did not see yet.
 * The floor plan covers only a square area around the player (`areaMeters`), because the walk grid of a large level
 * has millions of cells. A worker makes the next area before the player leaves the old one.
 */
export class MiniMap {
  private plan: FloorPlan | undefined;
  private level: Level | undefined;
  /** The middle of the area that the worker makes now. */
  private asked: Point | undefined;
  /** Each new level or reset makes the replies of older jobs stale. */
  private job = 0;
  private band: number | undefined;
  private size = 0;
  /** The keys of the cells that the player saw, in all areas of the level. */
  private readonly seenKeys = new Set<string>();
  /** The cells of the area that the player saw, and the cells that it did not see yet. */
  private seen: Cell[] = [];
  private hidden: Cell[] = [];
  private looked = 0;
  private stale = false;
  private drawnAt = 0;
  private readonly colors = new Map<string, string>();

  private readonly canvas: HTMLCanvasElement;
  private readonly onError: (message: string) => void;

  constructor(canvas: HTMLCanvasElement, onError: (message: string) => void) {
    this.canvas = canvas;
    this.onError = onError;
    window.addEventListener("resize", () => (this.size = 0));
  }

  /** The number of floor cells that the player saw (tests). */
  get discovered(): number {
    return this.seenKeys.size;
  }

  /** Covers the full floor again. */
  reset(): void {
    this.seenKeys.clear();
    this.sortCells();
  }

  /** Splits the cells of the area into seen and hidden cells. */
  private sortCells(): void {
    const cells = this.plan?.cells ?? [];
    this.seen = cells.filter((cell) => this.seenKeys.has(cell.key));
    this.hidden = cells.filter((cell) => !this.seenKeys.has(cell.key));
    this.looked = 0;
    this.band = undefined;
  }

  /** Asks for the next area when the player comes near the edge of the area. One area is in work at a time. */
  private askArea(level: Level, own: PlayerState): void {
    if (this.asked) return;
    const center = this.plan?.center;
    const off = center ? Math.max(Math.abs(own.x - center.x), Math.abs(own.z - center.z)) : Infinity;
    if (off <= areaMeters / 2 - SHOWN_METERS - askAheadMeters) return;
    const asked = { x: own.x, y: own.y, z: own.z };
    this.asked = asked;
    const job = this.job;
    requestArea(level, asked, areaMeters / 2).then(
      (area) => {
        if (job !== this.job) return;
        this.asked = undefined;
        this.plan = floorPlan(area, asked);
        this.sortCells();
      },
      (error: unknown) => {
        if (job !== this.job) return;
        this.onError(error instanceof Error ? error.message : String(error));
      },
    );
  }

  /** Removes the fog from the floor in sight. It tests some cells in each frame, so a large room opens in a moment. */
  private discover(level: Level, own: PlayerState): void {
    const eye = eyePosition(own);
    let looks = 0;
    for (let count = this.hidden.length; count > 0 && looks < looksPerFrame && this.hidden.length > 0; count -= 1) {
      this.looked = (this.looked + 1) % this.hidden.length;
      const cell = this.hidden[this.looked]!;
      // The knee height: a low box or a step does not hide the floor behind it.
      const [dx, dy, dz] = [cell.place.x - eye[0], cell.place.y + 0.5 - eye[1], cell.place.z - eye[2]];
      const distance = Math.hypot(dx, dy, dz);
      if (distance > fogMeters) continue;
      looks += 1;
      if (distance > 0.5 && raycastLevel(level, eye, [dx / distance, dy / distance, dz / distance], distance) !== undefined) continue;
      this.seenKeys.add(cell.key);
      this.seen.push(cell);
      this.hidden[this.looked] = this.hidden.at(-1)!;
      this.hidden.pop();
      this.stale = true;
    }
  }

  draw(level: Level, own: PlayerState, yaw: number, goal: Point | undefined, guards: readonly Point[], friends: readonly Point[] = [], signs: readonly MapSign[] = []): void {
    if (level !== this.level) {
      this.level = level;
      this.plan = undefined;
      this.asked = undefined;
      this.job += 1;
      this.reset();
    }
    this.askArea(level, own);
    const { canvas } = this;
    if (this.size === 0) {
      this.size = Math.round(canvas.clientWidth * Math.min(2, window.devicePixelRatio));
      if (this.size === 0) return;
      canvas.width = canvas.height = this.size;
    }
    const plan = this.plan;
    // The floors near the own height are bright. The drawing changes only when the player goes up or down.
    const band = Math.round((own.y * 2) / floorMeters);
    if (own.alive) this.discover(level, own);
    const now = performance.now();
    if (plan && (band !== this.band || (this.stale && now - this.drawnAt > 100))) {
      this.band = band;
      this.stale = false;
      this.drawnAt = now;
      this.drawFloor(plan, (band * floorMeters) / 2);
    }

    const context = canvas.getContext("2d")!;
    const half = this.size / 2;
    const scale = half / radiusMeters;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, this.size, this.size);
    context.translate(half, half);
    context.rotate(yaw);
    context.scale(scale, scale);
    // The first area of a level comes from the worker a moment after the start. Until then, the map shows only the marks.
    if (plan) {
      context.drawImage(
        plan.image,
        plan.minX - own.x,
        plan.minZ - own.z,
        plan.image.width / pixelsPerMeter,
        plan.image.height / pixelsPerMeter,
      );
    }

    context.setTransform(1, 0, 0, 1, half, half);
    context.lineJoin = "round";
    const mark = this.size * feedback.miniMap.markShare;
    const at = (point: Point) => {
      const place = mapPlace(own, yaw, point, radiusMeters);
      return { x: place.x * (half - mark), y: place.y * (half - mark) };
    };
    const shape = (color: string, draw: () => void) => {
      context.beginPath();
      draw();
      context.lineWidth = mark * 0.55;
      context.strokeStyle = this.color("line");
      context.stroke();
      context.fillStyle = this.color(color);
      context.fill();
    };
    if (goal) {
      // X marks the spot.
      const { x, y } = at(goal);
      for (const [width, color] of [[0.95, "line"], [0.5, "goal"]] as const) {
        context.beginPath();
        for (const side of [-1, 1]) {
          context.moveTo(x - mark * 0.8, y - mark * 0.8 * side);
          context.lineTo(x + mark * 0.8, y + mark * 0.8 * side);
        }
        context.lineWidth = mark * width;
        context.strokeStyle = this.color(color);
        context.stroke();
      }
    }
    for (const sign of signs) {
      const { x, y } = at(sign);
      sign.draw({ context, x, y, size: mark, color: (name) => this.color(name), shape });
    }
    for (const friend of friends) {
      const { x, y } = at(friend);
      shape("own", () => context.arc(x, y, mark * 0.75, 0, Math.PI * 2));
    }
    for (const guard of guards) {
      const { x, y } = at(guard);
      const rise = guard.y - own.y;
      // A dot is on the same floor. A triangle points up or down to a guard on another floor.
      shape("guard", () => {
        if (Math.abs(rise) < floorMeters) return context.arc(x, y, mark * 0.75, 0, Math.PI * 2);
        const tip = rise > 0 ? -mark : mark;
        context.moveTo(x, y + tip);
        context.lineTo(x + mark, y - tip * 0.7);
        context.lineTo(x - mark, y - tip * 0.7);
        context.closePath();
      });
    }
    shape("own", () => {
      context.moveTo(0, -mark * 1.3);
      context.lineTo(mark, mark);
      context.lineTo(0, mark * 0.45);
      context.lineTo(-mark, mark);
      context.closePath();
    });
  }

  /** A map color of tokens.css. The style read is slow, so each color is read one time. */
  private color(name: string): string {
    let color = this.colors.get(name);
    if (color === undefined) this.colors.set(name, (color = getComputedStyle(this.canvas).getPropertyValue(`--hud-map-${name}`)));
    return color;
  }

  private drawFloor({ cell, image }: FloorPlan, height: number): void {
    const context = image.getContext("2d")!;
    context.clearRect(0, 0, image.width, image.height);
    const near: Cell[] = [];
    const other: Cell[] = [];
    for (const entry of this.seen) (Math.abs(entry.place.y - height) < floorMeters ? near : other).push(entry);
    const draw = (cells: readonly Cell[], alpha: number) => {
      context.globalAlpha = alpha;
      context.fillStyle = this.color("floor");
      context.beginPath();
      for (const { x, y } of cells) context.rect(x, y, cell, cell);
      context.fill();
      context.beginPath();
      for (const { x, y, ends } of cells) {
        if (ends.west) context.rect(x, y, 0, cell);
        if (ends.east) context.rect(x + cell, y, 0, cell);
        if (ends.north) context.rect(x, y, cell, 0);
        if (ends.south) context.rect(x, y + cell, cell, 0);
      }
      context.lineWidth = pixelsPerMeter * 0.3;
      context.strokeStyle = this.color("line");
      context.stroke();
    };
    draw(other, feedback.miniMap.otherFloorOpacity);
    draw(near, 1);
    context.globalAlpha = 1;
  }
}
