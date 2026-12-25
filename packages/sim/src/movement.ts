import tuning from "@game/data/movement.json" with { type: "json" };
import { TICK_SECONDS } from "./fixedClock.ts";
import { coversFromAbove, toBoxFrame } from "./level.ts";
import type { Level, LevelBox } from "./level.ts";

/** Space that stays between a player and a box. It prevents overlap from floating-point error. */
const SKIN = 1e-5;

export interface Body {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  onGround: boolean;
  /** 0 stands, 1 crouches. Without it, the body stands. */
  crouch?: number;
}

/** The height of a body. A crouch lowers the top. The feet stay at their place. */
export function bodyHeight(crouch = 0): number {
  return tuning.height + (tuning.crouch.height - tuning.height) * crouch;
}

function overlaps(body: Body, box: LevelBox, y = body.y, height = bodyHeight(body.crouch)): boolean {
  return y + height > box.min[1] && y < box.max[1] && coversFromAbove(box, body.x, body.z, tuning.halfWidth);
}

/** Tells if a body has room for the height of the crouch value `crouch` at its place. */
export function hasRoom(body: Body, level: Level, crouch: number): boolean {
  const height = bodyHeight(crouch);
  return !level.boxes.some((box) => overlaps(body, box, body.y, height));
}

/** A body that was this near the top or the bottom of a box before a move counts as on it or under it. */
const OVERLAP_TOLERANCE = 1e-6;

/** The number of walls in a row that can push a body in one step. After that the body stays at its old place. */
const MAX_PUSHES = 4;

/** Moves a body out of a box, the shortest way. Gives the direction of the push (length 1). */
function pushOut(body: Body, box: LevelBox): { x: number; z: number } {
  const half = tuning.halfWidth;
  const local = toBoxFrame(box, body.x, body.z);
  const insideX = Math.max(-local.halfX, Math.min(local.halfX, local.x));
  const insideZ = Math.max(-local.halfZ, Math.min(local.halfZ, local.z));
  let x = local.x - insideX;
  let z = local.z - insideZ;
  const gap = Math.hypot(x, z);
  let push: number;
  if (box.yaw && gap > 1e-9) {
    // The middle of the body is outside: away from the nearest point of the box.
    x /= gap;
    z /= gap;
    push = half - gap + SKIN;
  } else {
    // Out of the nearest side.
    const pushX = local.halfX + half - Math.abs(local.x);
    const pushZ = local.halfZ + half - Math.abs(local.z);
    x = pushX <= pushZ ? Math.sign(local.x) || 1 : 0;
    z = pushX <= pushZ ? 0 : Math.sign(local.z) || 1;
    push = Math.min(pushX, pushZ) + SKIN;
  }
  // Back from the frame of the box to the frame of the level.
  const cos = Math.cos(box.yaw ?? 0);
  const sin = Math.sin(box.yaw ?? 0);
  const normal = { x: x * cos + z * sin, z: z * cos - x * sin };
  body.x += normal.x * push;
  body.z += normal.z * push;
  return normal;
}

/**
 * Moves a body that starts a little inside a wall out of it, the shortest way. Without this, the first step puts the
 * body on the far side of that wall: an enemy fell out of the level there, and the mission had no end.
 */
export function clearOfWalls(body: Body, level: Level): void {
  const start = { x: body.x, z: body.z };
  const wall = () => level.boxes.find((box) => box.max[1] - body.y > tuning.stepHeight && overlaps(body, box));
  for (let push = 0; push < MAX_PUSHES; push += 1) {
    const box = wall();
    if (!box) return;
    pushOut(body, box);
  }
  if (!wall()) return;
  // No free place near: the body stays where the level puts it.
  body.x = start.x;
  body.z = start.z;
}

/** Slides a body along turned walls after a step. `start` is its place before the step. */
function slideAlongTurnedWalls(body: Body, level: Level, start: { x: number; z: number }): void {
  for (let push = 0; push < MAX_PUSHES; push += 1) {
    const box = level.boxes.find((other) => overlaps(body, other));
    if (!box) return;
    const normal = pushOut(body, box);
    const into = body.vx * normal.x + body.vz * normal.z;
    if (into < 0) {
      body.vx -= into * normal.x;
      body.vz -= into * normal.z;
    }
  }
  if (!level.boxes.some((other) => overlaps(body, other))) return;
  // A corner that is too narrow for the body.
  body.x = start.x;
  body.z = start.z;
  body.vx = 0;
  body.vz = 0;
}

function moveSideways(body: Body, level: Level, axis: "x" | "z", distance: number, canStep: boolean): void {
  if (distance === 0) return;
  const index = axis === "x" ? 0 : 2;
  const start = { x: body.x, z: body.z };
  body[axis] += distance;
  for (const box of level.boxes) {
    if (!overlaps(body, box)) continue;
    const top = box.max[1] + SKIN;
    const isStep = canStep && top - body.y <= tuning.stepHeight;
    if (isStep && !level.boxes.some((other) => overlaps(body, other, top))) {
      body.y = top;
      continue;
    }
    if (box.yaw) {
      slideAlongTurnedWalls(body, level, start);
      return;
    }
    body[axis] =
      distance > 0
        ? box.min[index] - tuning.halfWidth - SKIN
        : box.max[index] + tuning.halfWidth + SKIN;
    if (axis === "x") body.vx = 0;
    else body.vz = 0;
  }
}

/** Moves a body for one tick and stops it at boxes. It walks up low steps. */
export function moveBody(body: Body, level: Level, seconds: number): void {
  const canStep = body.onGround;
  // Both distances first: a turned wall changes the two speeds together.
  const distanceX = body.vx * seconds;
  const distanceZ = body.vz * seconds;
  moveSideways(body, level, "x", distanceX, canStep);
  moveSideways(body, level, "z", distanceZ, canStep);

  const drop = body.vy * seconds;
  const fromY = body.y;
  const height = bodyHeight(body.crouch);
  body.y += drop;
  body.onGround = false;
  for (const box of level.boxes) {
    if (!overlaps(body, box)) continue;
    // A body that rises into a box from below: the head stops at the box.
    if (drop > 0 && fromY + height <= box.min[1] + OVERLAP_TOLERANCE) {
      body.y = box.min[1] - height - SKIN;
      body.vy = 0;
      continue;
    }
    // A body that falls or stands: it lands on a box when its feet were on or over the top, or on a low step.
    if (drop <= 0 && (fromY >= box.max[1] - OVERLAP_TOLERANCE || box.max[1] - body.y <= tuning.stepHeight)) {
      body.y = box.max[1] + SKIN;
      body.onGround = true;
      body.vy = 0;
      continue;
    }
    // The other overlaps come from a move without a collision test: the train carries its riders. A box over the
    // feet is a ceiling on the head: the body goes down under it. Before, the body went onto the top of each box
    // that it touched (a player in the cab of a train stood on the roof of the tunnel).
    if (body.y < box.min[1]) {
      body.y = box.min[1] - height - SKIN;
      body.vy = Math.min(0, body.vy);
      continue;
    }
    // A wall higher than a step around the feet: the body goes out of it to the side.
    pushOut(body, box);
  }
  if (canStep && !body.onGround && body.vy <= 0) stepDown(body, level);
}

/** Another player in the way. */
export type Obstacle = Pick<Body, "x" | "y" | "z" | "crouch">;

/**
 * Stops a body at the other players after a step: it slides along them and never goes through. Only this body moves.
 * `start` is its place before the step. Two bodies that overlap already (a respawn in a narrow place) can go apart,
 * but not nearer. The client uses the same function for prediction.
 */
export function keepOffPlayers(body: Body, start: { readonly x: number; readonly y: number; readonly z: number }, others: readonly Obstacle[], level: Level): void {
  const { meters, headShare, slideSpeed } = tuning.players;
  const inReach = (other: Obstacle) =>
    body.y < other.y + bodyHeight(other.crouch) && body.y + bodyHeight(body.crouch) > other.y && Math.hypot(body.x - other.x, body.z - other.z) < meters;
  const limitOf = (other: Obstacle) => Math.min(meters, Math.hypot(start.x - other.x, start.z - other.z));
  const beside: Obstacle[] = [];
  for (const other of others) {
    if (!inReach(other)) continue;
    const height = bodyHeight(other.crouch);
    let [x, z] = [body.x - other.x, body.z - other.z];
    let distance = Math.hypot(x, z);
    if (distance < 1e-6) [x, z, distance] = [1, 0, 1];
    if (body.y > other.y + height * headShare) {
      // On the head: the body stays over it and slides off.
      const up = { ...body, y: other.y + height };
      if (hasRoom(up, level, body.crouch ?? 0)) body.y = up.y;
      body.vy = 0;
      body.onGround = false;
      const off = { ...body, x: body.x + (x / distance) * slideSpeed * TICK_SECONDS, z: body.z + (z / distance) * slideSpeed * TICK_SECONDS };
      if (hasRoom(off, level, body.crouch ?? 0)) [body.x, body.z] = [off.x, off.z];
      continue;
    }
    beside.push(other);
    const limit = limitOf(other);
    if (Math.hypot(body.x - other.x, body.z - other.z) >= limit) continue;
    const out = { ...body, x: other.x + (x / distance) * limit, z: other.z + (z / distance) * limit };
    if (hasRoom(out, level, body.crouch ?? 0)) [body.x, body.z] = [out.x, out.z];
    const into = (body.vx * x + body.vz * z) / distance;
    if (into < 0) {
      body.vx -= (into * x) / distance;
      body.vz -= (into * z) / distance;
    }
  }
  // Between two players, or between a player and a wall: there is no way.
  if (!beside.some((other) => Math.hypot(body.x - other.x, body.z - other.z) < limitOf(other) - 1e-6)) return;
  body.x = start.x;
  body.z = start.z;
  if (!hasRoom(body, level, body.crouch ?? 0)) body.y = start.y;
  body.vx = body.vz = 0;
}

/**
 * Puts a walking body on a lower step below it. Without this, a body that walks down stairs falls from step to step,
 * and each fall ends in a landing. A body that jumps does not step down.
 */
function stepDown(body: Body, level: Level): void {
  let floor = -Infinity;
  for (const box of level.boxes) {
    const top = box.max[1];
    if (top > body.y || top < body.y - tuning.stepHeight || top <= floor) continue;
    if (coversFromAbove(box, body.x, body.z, tuning.halfWidth)) floor = top;
  }
  if (floor === -Infinity) return;
  body.y = floor + SKIN;
  body.vy = 0;
  body.onGround = true;
}
