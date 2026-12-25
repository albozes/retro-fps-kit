import { canSee, nearNode } from "./bot.ts";
import { getWeapon } from "./catalog.ts";
import { TICK_RATE, TICK_SECONDS } from "./fixedClock.ts";
import type { Level } from "./level.ts";
import { clamp, hash01, wrapAngle } from "./math.ts";
import type { Vec3 } from "./math.ts";
import type { NavGrid } from "./navGrid.ts";
import { MAX_PITCH, eyePosition, shotSpread } from "./player.ts";
import type { PlayerInput, PlayerState } from "./player.ts";

/**
 * A pilot plays one actor of a scene from a list of steps. It knows no shortcuts: it sends the inputs of a player
 * (move, look, fire), so the actor walks, aims and shoots under the rules of the game.
 */

/** A point in the world, or a person by name. "guard" is the nearest living guard that the actor sees. */
export type AimPoint = Vec3 | string;

interface Manner {
  /** Where the actor looks. Without it: the way ahead, or the last view direction. */
  readonly look?: AimPoint;
  /** How fast the view turns. 1 is a normal player, 2 is twice as fast. */
  readonly turn?: number;
  readonly crouch?: boolean;
  /** Shoots at each guard that it sees, also while it walks. */
  readonly fight?: boolean;
  /** The part of the body that the actor aims at: "head" kills with one hit, "body" needs more. Default "body". */
  readonly aim?: "head" | "body";
  /**
   * Plays like a person and not like a machine, 0 to 1: the first aim is off and gets better, the hand shakes, each
   * shot kicks, some shots miss, the fire comes in bursts, and side steps have pauses and crouches. Default 0.
   */
  readonly human?: number;
}

export type Step =
  | (Manner & { readonly do: "wait"; readonly seconds: number })
  /** Walks on the shortest way. `pace` is the part of the full speed, 0 to 1. */
  | (Manner & { readonly do: "walk"; readonly to: Vec3; readonly run?: boolean; readonly pace?: number })
  /** Fights until no guard is left in sight for a moment, until `kills` guards are down, or at most for `seconds`. */
  | (Manner & { readonly do: "fight"; readonly seconds: number; readonly kills?: number; readonly move?: "stand" | "strafe" | "advance" })
  /** Aims and fires an exact number of shots. */
  | (Manner & { readonly do: "shoot"; readonly at: AimPoint; readonly shots: number })
  | (Manner & { readonly do: "reload" })
  | (Manner & { readonly do: "jump" })
  /** Presses the special button (`PlayerInput.special`). Look at the target first. */
  | (Manner & { readonly do: "special" })
  /** Presses the interact button. Look at the thing first. */
  | (Manner & { readonly do: "interact" });

export interface PilotWorld {
  readonly level: Level;
  readonly nav: NavGrid;
  people(): readonly PlayerState[];
  person(name: string): PlayerState | undefined;
  /** Tells if two people are enemies. */
  foe(self: number, id: number): boolean;
}

export interface Pilot {
  next(self: PlayerState): Omit<PlayerInput, "sequence" | "viewTick">;
}

/** The view follows its aim point like a damped spring: it starts and stops softly, as a steady hand does. */
const TURN_RATE = 11;
/** The actor looks at the way this far ahead. */
const LOOK_AHEAD_METERS = 3.2;
const ARRIVE_METERS = 0.25;
const CORNER_METERS = 0.45;
/** Seconds from the first sight of a guard to the first shot. */
const REACTION_SECONDS = 0.16;
const SIGHT_METERS = 40;
/** A fight ends when the actor sees no guard for this time. */
const CLEAR_SECONDS = 0.8;
/** The errors of a person (`human: 1`). Angles in radians. */
const HUMAN = {
  reactionSeconds: 0.14,
  /** The first aim at a new target misses by up to this much. The error halves in each `settleSeconds`. */
  firstError: 0.085,
  settleSeconds: 0.2,
  /** The slow drift of the hand. */
  sway: 0.011,
  /** Each shot turns the view up, and a little to one side. */
  kickUp: 0.17,
  kickSide: 0.11,
  /** The shot starts when the view is this near the target, in meters at the target. */
  tolerance: 0.34,
  /** Seconds of fire and of pause between two bursts. */
  burst: [0.3, 0.75],
  pause: [0.12, 0.3],
  /** Seconds until the next change of the side step. */
  stride: [0.35, 1.1],
} as const;
const AIM_HEIGHT = { head: 1.62, body: 1.2 } as const;

export function createPilot(id: number, script: readonly Step[], world: PilotWorld): Pilot {
  const { level, nav } = world;
  let index = 0;
  let started = false;
  /** Ticks in this step. */
  let ticks = 0;
  let view: { yaw: number; pitch: number; yawSpeed: number; pitchSpeed: number } | undefined;
  let path: { x: number; y: number; z: number }[] = [];
  let targetId: number | undefined;
  let sightTicks = 0;
  let clearTicks = 0;
  let firstShot = 0;
  let downAtStart = 0;
  /** The state of a human player: the time, the burst, the side step and the smooth stick. */
  let clock = 0;
  let draws = 0;
  let shots: number | undefined;
  let burst = { fire: true, until: 0 };
  let stride = { side: 0, crouch: false, until: 0 };
  let stick = { x: 0, z: 0 };
  const draw = () => hash01(id * 977 + (draws += 1), 1931);
  const between = ([low, high]: readonly [number, number]) => low + (high - low) * draw();
  let miss = { yaw: 0, pitch: 0, height: 0 };

  const downGuards = () => world.people().filter((person) => world.foe(id, person.id) && !person.alive).length;
  const aimSpot = (person: PlayerState, part: "head" | "body"): Vec3 => [person.x, person.y + AIM_HEIGHT[part] * (1 - 0.35 * person.crouch), person.z];

  /** The guard that the actor fights: the last one while it lives and shows, else the one that needs the smallest turn. */
  function foeInSight(self: PlayerState, part: "head" | "body"): PlayerState | undefined {
    const eye = eyePosition(self);
    const seen = world.people().filter((person) => world.foe(id, person.id) && person.alive && Math.hypot(person.x - self.x, person.z - self.z) < SIGHT_METERS && canSee(level, eye, aimSpot(person, part)));
    const last = seen.find((person) => person.id === targetId);
    if (last) return last;
    const cost = (person: PlayerState) => Math.hypot(person.x - self.x, person.z - self.z) + 6 * Math.abs(wrapAngle(Math.atan2(-(person.x - self.x), -(person.z - self.z)) - view!.yaw));
    return seen.sort((a, b) => cost(a) - cost(b))[0];
  }

  function pointOf(aim: AimPoint, self: PlayerState, part: "head" | "body"): Vec3 | undefined {
    if (typeof aim !== "string") return aim;
    const person = aim === "guard" ? foeInSight(self, part) : world.person(aim);
    return person && aimSpot(person, part);
  }

  function plan(self: PlayerState, to: Vec3): void {
    const from = nearNode(nav, self);
    const goal = nearNode(nav, { x: to[0], y: to[1], z: to[2] });
    const nodes = from >= 0 && goal >= 0 ? nav.findPath(from, goal, Infinity) : undefined;
    if (!nodes) throw new Error(`The actor ${id} finds no way from ${[self.x, self.y, self.z].map((v) => v.toFixed(1)).join(", ")} to ${to.join(", ")}.`);
    // Straight lines between the corners.
    path = [];
    let from0 = 0;
    while (from0 < nodes.length - 1) {
      let next = from0 + 1;
      for (let far = Math.min(nodes.length - 1, from0 + 120); far > next; far -= 1) {
        if (nav.canWalkStraight(nodes[from0]!, nodes[far]!)) {
          next = far;
          break;
        }
      }
      path.push(nav.position(nodes[next]!));
      from0 = next;
    }
    path[Math.max(0, path.length - 1)] = { x: to[0], y: to[1], z: to[2] };
  }

  /** The point on the way, some meters ahead. */
  function ahead(self: PlayerState): Vec3 | undefined {
    let left = LOOK_AHEAD_METERS;
    let from = { x: self.x, y: self.y, z: self.z };
    for (const corner of path) {
      const length = Math.hypot(corner.x - from.x, corner.z - from.z);
      if (length >= left) {
        const part = left / length;
        return [from.x + (corner.x - from.x) * part, from.y + (corner.y - from.y) * part + 1.5, from.z + (corner.z - from.z) * part];
      }
      left -= length;
      from = corner;
    }
    return undefined;
  }

  /** Turns the view. It gives the angle that is left, in radians. */
  function turnTo(self: PlayerState, point: Vec3 | undefined, rate: number, target?: PlayerState, human = 0): number {
    const eye = eyePosition(self);
    const v = view!;
    let wantYaw = v.yaw;
    let wantPitch = v.pitch;
    const omega = TURN_RATE * rate;
    let lead = 0;
    if (point) {
      const flat = Math.hypot(point[0] - eye[0], point[2] - eye[2]);
      if (flat > 0.05) wantYaw = Math.atan2(-(point[0] - eye[0]), -(point[2] - eye[2]));
      wantPitch = clamp(Math.atan2(point[1] - eye[1], flat), -MAX_PITCH, MAX_PITCH);
    }
    if (point && target) {
      // The spring trails behind a target that moves across. A good player leads it by the same angle.
      const [dx, dz] = [point[0] - eye[0], point[2] - eye[2]];
      const [vx, vz] = [target.vx - self.vx, target.vz - self.vz];
      lead = clamp(((dz * vx - dx * vz) / Math.max(1, dx * dx + dz * dz)) * (2 / omega), -0.5, 0.5);
    }
    // A person swings a little too far and comes back.
    const damping = 2 - 0.55 * human;
    const settle = Math.pow(0.5, (sightTicks * TICK_SECONDS) / HUMAN.settleSeconds);
    const sway = (a: number, b: number) => HUMAN.sway * human * (Math.sin(clock * a + id) + 0.6 * Math.sin(clock * b + 2 * id));
    const yawError = wrapAngle(wantYaw + lead + human * miss.yaw * settle + sway(2.3, 5.1) - v.yaw);
    const pitchError = wantPitch + human * miss.pitch * settle + sway(1.9, 4.3) * 0.6 - v.pitch;
    v.yawSpeed += (omega * omega * yawError - damping * omega * v.yawSpeed) * TICK_SECONDS;
    v.pitchSpeed += (omega * omega * pitchError - damping * omega * v.pitchSpeed) * TICK_SECONDS;
    v.yaw += v.yawSpeed * TICK_SECONDS;
    v.pitch = clamp(v.pitch + v.pitchSpeed * TICK_SECONDS, -MAX_PITCH, MAX_PITCH);
    return Math.hypot(wrapAngle(wantYaw - v.yaw) * Math.cos(wantPitch), wantPitch - v.pitch);
  }

  return {
    next(self) {
      view ??= { yaw: self.yaw, pitch: self.pitch, yawSpeed: 0, pitchSpeed: 0 };
      const step = script[index];
      const rate = step?.turn ?? 1;
      const part = step?.aim ?? "body";
      const human = step?.human ?? 0;
      clock += TICK_SECONDS;
      if (human > 0 && shots !== undefined && self.shotCount > shots) {
        view.pitchSpeed += human * HUMAN.kickUp * (0.6 + 0.8 * draw());
        view.yawSpeed += human * HUMAN.kickSide * (draw() * 2 - 1);
      }
      shots = self.shotCount;
      let move = { x: 0, z: 0 };
      let pace = 1;
      let fire = false;
      let done = false;
      const input = { jump: false, reload: false, run: false, crouch: step?.crouch ?? false, interact: false, special: false };
      if (!started) {
        started = true;
        ticks = 0;
        clearTicks = 0;
        firstShot = self.shotCount;
        downAtStart = downGuards();
        if (step?.do === "walk") plan(self, step.to);
      }
      ticks += 1;
      const seconds = ticks * TICK_SECONDS;

      let look: Vec3 | undefined = step?.look === undefined ? undefined : pointOf(step.look, self, part);
      const foe = step && (step.do === "fight" || step.fight) ? foeInSight(self, part) : undefined;
      if (foe && foe.id !== targetId && human > 0) {
        const angle = draw() * 2 * Math.PI;
        const size = HUMAN.firstError * (0.4 + 0.6 * draw());
        // A person aims at the middle of the body, sometimes lower, sometimes higher.
        miss = { yaw: Math.cos(angle) * size, pitch: Math.sin(angle) * size * 0.5, height: -0.25 + 0.4 * draw() };
      }
      sightTicks = foe && foe.id === targetId ? sightTicks + 1 : 0;
      targetId = foe?.id;
      if (foe) {
        const [x, y, z] = aimSpot(foe, part);
        look = [x, y + human * miss.height, z];
      }

      if (step?.do === "walk") {
        while (path.length > 0 && Math.hypot(path[0]!.x - self.x, path[0]!.z - self.z) < (path.length > 1 ? CORNER_METERS : ARRIVE_METERS)) path.shift();
        const corner = path[0];
        if (corner) {
          move = { x: corner.x - self.x, z: corner.z - self.z };
          look ??= ahead(self);
          input.run = step.run === true;
          pace = step.pace ?? 1;
        } else done = true;
      } else if (step?.do === "wait") {
        done = seconds >= step.seconds;
      } else if (step?.do === "fight") {
        clearTicks = foe ? 0 : clearTicks + 1;
        const kills = downGuards() - downAtStart;
        done = seconds >= step.seconds || (step.kills !== undefined ? kills >= step.kills : clearTicks * TICK_SECONDS >= CLEAR_SECONDS);
        if (foe && step.move && step.move !== "stand") {
          const [dx, dz] = [foe.x - self.x, foe.z - self.z];
          const length = Math.hypot(dx, dz) || 1;
          if (step.move === "advance") move = length > 3 ? { x: dx, z: dz } : { x: 0, z: 0 };
          else {
            // Side steps of a changing length, so the actor is no metronome.
            let side = hash01(id, Math.floor(seconds / 0.7)) < 0.5 ? -1 : 1;
            if (human > 0) {
              if (clock >= stride.until) {
                const kind = draw();
                // Half of the time to the other side, else a stop, often on the knee.
                stride = kind < 0.55 ? { side: stride.side > 0 ? -1 : 1, crouch: false, until: clock + between(HUMAN.stride) } : { side: 0, crouch: kind < 0.88, until: clock + between(HUMAN.stride) };
              }
              side = stride.side;
              input.crouch ||= stride.crouch;
            }
            move = { x: (-dz / length) * side, z: (dx / length) * side };
          }
        }
      } else if (step?.do === "shoot") {
        const point = pointOf(step.at, self, part);
        if (point) look = point;
        done = self.shotCount - firstShot >= step.shots;
      } else if (step?.do === "reload") {
        input.reload = ticks === 1;
        done = ticks > 2 && self.reloadTicks === 0;
      } else if (step?.do === "jump") {
        input.jump = ticks === 1;
        done = ticks > 3 && self.onGround;
      } else if (step?.do === "special") {
        input.special = ticks === 1;
        done = ticks > 1;
      } else if (step?.do === "interact") {
        input.interact = true;
        done = ticks > 2;
      }

      const rest = turnTo(self, look, foe ? rate * (1.4 - 0.4 * human) : rate, foe, human);
      if (look && (foe || step?.do === "shoot") && !done) {
        const distance = Math.hypot(look[0] - self.x, look[2] - self.z);
        // The view must point at the body (a half width of 0.16 m), not only near it.
        // A weapon that spreads its shots starts a little earlier.
        const spread = (shotSpread(getWeapon(self.weapon), self.bloom + (getWeapon(self.weapon).bloom?.degreesPerShot ?? 0)) * Math.PI) / 180;
        const close = rest < spread + Math.max(0.008, Math.atan2((part === "head" ? 0.08 : 0.16) + human * HUMAN.tolerance, distance));
        fire = close && (step?.do === "shoot" || sightTicks > (REACTION_SECONDS + human * HUMAN.reactionSeconds) * TICK_RATE);
        if (human > 0) {
          if (clock >= burst.until) burst = { fire: !burst.fire, until: clock + between(burst.fire ? HUMAN.pause : HUMAN.burst) };
          fire &&= burst.fire;
        }
      }
      if (done) {
        index += 1;
        started = false;
      }

      const length = Math.hypot(move.x, move.z);
      const { yaw, pitch } = view;
      const scale = length > 0.01 ? pace / length : 0;
      // The direction of a person changes softly, over about a tenth of a second.
      const soft = human > 0 && step?.do !== "walk" ? 0.16 : 1;
      stick = { x: stick.x + (move.x * scale - stick.x) * soft, z: stick.z + (move.z * scale - stick.z) * soft };
      const moveForward = clamp(-stick.x * Math.sin(yaw) - stick.z * Math.cos(yaw), -1, 1);
      const moveRight = clamp(stick.x * Math.cos(yaw) - stick.z * Math.sin(yaw), -1, 1);
      return { moveRight, moveForward, yaw, pitch, fire, ...input };
    },
  };
}
