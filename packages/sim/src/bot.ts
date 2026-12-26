import { getWeapon } from "./catalog.ts";
import botData from "@game/data/bots.json" with { type: "json" };
import movement from "@game/data/movement.json" with { type: "json" };
import { TICK_SECONDS, secondsToTicks } from "./fixedClock.ts";
import { raycastBoxes, raycastLevel } from "./level.ts";
import type { Level } from "./level.ts";
import { approach, clamp, directionFrom, hash01, wrapAngle } from "./math.ts";
import type { Vec3 } from "./math.ts";
import type { NavGrid } from "./navGrid.ts";
import { eyePosition } from "./player.ts";
import type { PlayerInput, PlayerState } from "./player.ts";

const DEGREES = Math.PI / 180;
/** The aim heights for the sight test. They do not change with the difficulty. */
const { aim } = botData;

type BotSections = Pick<typeof botData, "navigation" | "spacing" | "senses" | "reaction" | "aim" | "combat" | "shots">;

/** The bot values of one difficulty: the `normal` values of bots.json with the changes of the difficulty. */
export interface BotTuning extends BotSections {
  /** The health of each bot. Without it, the health of the character. */
  readonly health?: number;
}

type DifficultyChanges = { readonly health?: number } & { readonly [K in keyof BotSections]?: Partial<BotSections[K]> };
const difficulties = botData.difficulty.levels as Record<string, DifficultyChanges>;

/** The difficulty of a match without a choice. */
export const DEFAULT_DIFFICULTY = botData.difficulty.default;

/** The difficulty ids, from easy to hard (the order of bots.json). */
export function difficultyIds(): string[] {
  return Object.keys(difficulties);
}

export function hasDifficulty(id: string): boolean {
  return Object.hasOwn(difficulties, id);
}

export function botTuning(difficulty: string = DEFAULT_DIFFICULTY): BotTuning {
  const changes = difficulties[difficulty];
  if (!changes) throw new Error(`The difficulty "${difficulty}" does not exist.`);
  const merge = <K extends keyof BotSections>(key: K): BotSections[K] => ({ ...botData[key], ...changes[key] }) as BotSections[K];
  return {
    navigation: merge("navigation"),
    spacing: merge("spacing"),
    senses: merge("senses"),
    reaction: merge("reaction"),
    aim: merge("aim"),
    combat: merge("combat"),
    shots: merge("shots"),
    ...(changes.health === undefined ? {} : { health: changes.health }),
  };
}

/**
 * guard: stands at its post and looks around. suspicious: heard something and turns to it, then goes to look.
 * attack: fights a target from a firing place, or hides for a moment when hurt. It stays in this mode for
 * `holdSeconds` after the target is out of sight, with its gun on the last place.
 * chase: the target stays away. The hunters go to the last place, the other bots watch it.
 * search: a hunter looks into the hidden places near that place. Then the bot goes back to its post.
 */
export type BotMode = "guard" | "suspicious" | "attack" | "chase" | "search";

/** The part of the match that a bot can sense. */
export interface BotWorld {
  readonly tick: number;
  readonly level: Level;
  readonly nav: NavGrid;
  /** All players and bots of the match. */
  readonly players: readonly PlayerState[];
  isBot(id: number): boolean;
  /**
   * Asks for the right to shoot at a target. Only `shootersPerTarget` bots shoot at one target at a time.
   * The others aim and move. A bot keeps the right for some seconds, then rests.
   */
  mayFire(bot: number, target: number): boolean;
  /** Gives the right to shoot back, for example when the bot loses the target. */
  releaseFire(bot: number): void;
  /**
   * Asks for the right to leave the place and look for a target. Only `huntersPerTarget` bots hunt at a time.
   * Gives the number of the hunter (0 goes straight to the place, the others go around), or `undefined`.
   * A hunter asks in each tick. Without a question, the right ends.
   */
  mayHunt(bot: number, target: number | undefined): number | undefined;
  /** A bot sees a target and starts to fight. */
  spotted(bot: number, target: number): void;
  /** A bot notices something that it can comment. */
  remark(bot: number, remark: GuardRemark): void;
  /** Tells the bots near `from` that it sees `target` at a place. */
  shout(from: PlayerState, target: number, place: Point): void;
}

export interface Point {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** The way to a player for a bot that hunts it: the place of the player and the walk distances to that place. */
export interface HuntRoute {
  readonly place: Point;
  readonly distances: Float32Array;
}

/** The walk grid node under a place. Next to a wall the grid has no node: then the nearest one. */
export function nearNode(nav: NavGrid, place: Point): number {
  const here = nav.nodeAt(place.x, place.y + 0.1, place.z);
  if (here >= 0) return here;
  for (let ring = 1; ring <= 3; ring += 1) {
    for (let i = 0; i < 8; i += 1) {
      const angle = (Math.PI / 4) * i;
      const node = nav.nodeAt(place.x + Math.cos(angle) * nav.cell * ring, place.y + 0.1, place.z + Math.sin(angle) * nav.cell * ring);
      if (node >= 0) return node;
    }
  }
  return -1;
}

/**
 * hear: a guard heard something. lose: the player is not at the last known place. giveup: the guard stops the search.
 * hide: the guard goes into cover.
 */
export type GuardRemark = "hear" | "lose" | "giveup" | "hide";

export interface BotBrain {
  readonly mode: BotMode;
  /** The player that the bot fights or looks for. */
  readonly target: number | undefined;
  /** Gives the input of this tick. */
  think(self: PlayerState, world: BotWorld): PlayerInput;
  /** A shot sounded at a place. */
  hearShot(self: PlayerState, shooter: PlayerState, world: BotWorld): void;
  /** A human splashes through water near the bot. A guard turns to the place and goes to look. */
  hearSplash(self: PlayerState, player: PlayerState, world: BotWorld): void;
  /** A human runs on dry ground near the bot. A guard with a free line to the steps turns and goes to look. */
  hearSteps(self: PlayerState, player: PlayerState, world: BotWorld): void;
  /** A shot of `attacker` hit this bot. */
  hurt(self: PlayerState, attacker: PlayerState, world: BotWorld): void;
  /** Another bot shouts that it sees a target at a place. */
  alarm(target: number, place: Point, world: BotWorld): void;
  /** Clean-up phase: the bot learns where the player is now and walks there. A bot in a fight ignores it. */
  track(target: number, route: HuntRoute, world: BotWorld): void;
}

const between = (range: readonly number[], part: number) => range[0]! + (range[1]! - range[0]!) * part;
/** A gun is this far to the right of the eye. A bot fires only when the gun has a free line too, not only the eye. */
const GUN_SIDE_METERS = 0.35;
/** A shot into a wall that is nearer than this, and nearer than half of the way to the target, looks stupid. */
const NEAR_WALL_METERS = 3;
/** A bot without a free line looks again after this time. */
const BLOCKED_SECONDS = 0.3;

const flat = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.z - a.z);
const yawTo = (from: Point, to: Point) => Math.atan2(-(to.x - from.x), -(to.z - from.z));

/** Tells if the eye of `viewer` sees a point. */
export function canSee(level: Level, eye: Vec3, point: Vec3): boolean {
  const dx = point[0] - eye[0];
  const dy = point[1] - eye[1];
  const dz = point[2] - eye[2];
  const distance = Math.hypot(dx, dy, dz);
  if (distance < 1e-6) return true;
  const direction: Vec3 = [dx / distance, dy / distance, dz / distance];
  if (raycastLevel(level, eye, direction, distance) !== undefined) return false;
  // Tall plants hide what is in them or behind them (`concealment` in the level file).
  return level.concealment === undefined || raycastBoxes(level.concealment, eye, direction, distance) === undefined;
}

/** The points of a player that a bot looks for: the head and the chest, lower in a crouch. */
function visiblePoints(player: PlayerState): Vec3[] {
  const scale = 1 + (movement.crouch.hitZoneScale - 1) * player.crouch;
  return [
    [player.x, player.y + aim.headHeight * scale, player.z],
    [player.x, player.y + aim.chestHeight * scale, player.z],
  ];
}

/** Tells if a bot holds its room (`holdShare` in bots.json). The id decides, so each mission has another mix. */
export function holdsRoom(id: number, combat: BotTuning["combat"]): boolean {
  return hash01(id, 5501) < combat.holdShare;
}

export function createBotBrain(
  id: number,
  post: { readonly position: Vec3; readonly yaw: number },
  tuning: BotTuning = botTuning(),
): BotBrain {
  // The values of the difficulty of the match. They hide the module values of the same name.
  const { navigation, spacing, senses, reaction, aim, combat } = tuning;
  let mode: BotMode = "guard";
  let target: number | undefined;
  let lastSeen: Point | undefined;
  let lastSeenTick = 0;
  let seenSinceTick = 0;
  let fireFromTick = 0;
  let interest: Point | undefined;
  let modeTick = 0;
  let yaw = post.yaw;
  let pitch = 0;
  let random = 0;
  const roll = () => hash01(id, (random += 1));

  // Aim: an error for each shot. It shrinks while the bot sees the target. The gun drifts to a new error, it does not jump.
  let error = { yaw: 0, pitch: 0 };
  let wantedError = { yaw: 0, pitch: 0 };
  let nextShotTick = 0;
  let burstLeft = 0;
  let aimHead = false;
  /** The parts of the target that the bot saw last. It aims only at a part that it sees. */
  let seen = { head: true, chest: true };

  // Walking.
  let path: number[] = [];
  let pathIndex = 0;
  let pathGoal = -1;
  let repathTick = 0;
  let stuckTicks = 0;
  /** The move axes of the last tick. New axes approach the wanted axes at `steerPerSecond`, so a bot turns smoothly. */
  let steer = { moveForward: 0, moveRight: 0 };
  let lastPosition: Point = { x: post.position[0], y: post.position[1], z: post.position[2] };
  const home: Point = { x: post.position[0], y: post.position[1], z: post.position[2] };

  // Fighting: the bot goes to one place, stays there for some seconds and shoots from there.
  /** The place to go to. Without it, the bot stands. */
  let stand: Point | undefined;
  /** The tick of the next choice of a firing place. */
  let standUntil = 0;
  /** The bot hides: it walks to `place`, waits, reloads, and then fights again. */
  let cover: { readonly place: Point; readonly crouch: boolean; readonly giveUpTick: number; until?: number } | undefined;
  /** A bot falls back `retreatsPerFight` times in a fight, so it does not hide for ever. */
  let retreats = 0;
  let visible = false;
  /** The bot had the right to shoot since its last change of place. */
  let hadTurn = false;
  let holdSeconds = 0;

  // Hunting.
  let flank: Point | undefined;
  let searchPlace: Point | undefined;
  let searched: Point[] = [];
  let lookUntil = 0;
  /** The last route of `track`. It counts while `lastSeen` is its place: a new sight of the player replaces it. */
  let route: HuntRoute | undefined;
  /**
   * Some guards hold their room: they fight near their post and do not go to a noise in another room. The others go
   * to look, but not far. So the rooms ahead are not empty. A guard that `track` sends goes everywhere.
   */
  const range = holdsRoom(id, combat) ? combat.holdMeters : combat.roamMeters;
  let sent = false;
  const inRange = (place: Point) => sent || flat(home, place) <= range;
  /** A shout or a shot that the bot heard. It reacts after a moment, and each bot needs its own time. */
  let news: { readonly tick: number; readonly act: () => void } | undefined;

  // At the post: the bot looks one way for some seconds, then another way.
  let glance = 0;
  let glanceUntil = 0;

  let release = () => {};

  function setMode(next: BotMode, tick: number): void {
    if (next !== mode) modeTick = tick;
    if (mode === "attack" && next !== "attack") {
      release();
      stand = undefined;
      cover = undefined;
    }
    if (next !== mode) {
      flank = undefined;
      searchPlace = undefined;
      searched = [];
      lookUntil = 0;
    }
    if (next === "guard") retreats = 0;
    mode = next;
  }

  function seconds(tick: number, since: number): number {
    return (tick - since) * TICK_SECONDS;
  }

  /** Gives the nearest enemy that the bot sees now, or `undefined`. */
  function look(self: PlayerState, world: BotWorld): PlayerState | undefined {
    const eye = eyePosition(self);
    const fov = (mode === "guard" ? senses.guardFieldOfViewDegrees : senses.alertFieldOfViewDegrees) * DEGREES;
    let best: PlayerState | undefined;
    let bestDistance = Infinity;
    for (const other of world.players) {
      if (!other.alive || other.id === self.id || world.isBot(other.id)) continue;
      const distance = Math.hypot(other.x - self.x, other.y - self.y, other.z - self.z);
      if (distance > senses.sightMeters || distance >= bestDistance) continue;
      // The current target stays in view in each direction. A new one must be in the field of view.
      const inView = other.id === target || Math.abs(wrapAngle(yawTo(self, other) - yaw)) <= fov / 2;
      if (!inView) continue;
      const [head, chest] = visiblePoints(other).map((point) => canSee(world.level, eye, point)) as [boolean, boolean];
      if (!head && !chest) continue;
      seen = { head, chest };
      best = other;
      bestDistance = distance;
    }
    return best;
  }

  function spot(self: PlayerState, enemy: PlayerState, world: BotWorld): void {
    const { tick } = world;
    const near = flat(self, enemy) < reaction.nearMeters;
    const delay = near ? reaction.spotSecondsNear : reaction.spotSeconds;
    const fresh = mode !== "attack" || target !== enemy.id;
    if (fresh || (!visible && seconds(tick, lastSeenTick) > reaction.blinkSeconds)) {
      if (mode !== "attack") world.spotted(id, enemy.id);
      // A bot that already looks for the player reacts faster.
      const ready = mode === "guard" || mode === "suspicious" ? delay : delay * 0.6;
      fireFromTick = Math.max(fireFromTick, tick + secondsToTicks(ready));
      nextShotTick = Math.max(nextShotTick, fireFromTick);
      // A new look at the target starts with the full error.
      seenSinceTick = tick;
      rollError(self, enemy, tick);
      if (fresh) standUntil = fireFromTick + secondsToTicks(between(combat.standSeconds, roll()));
    }
    target = enemy.id;
    visible = true;
    lastSeen = { x: enemy.x, y: enemy.y, z: enemy.z };
    lastSeenTick = tick;
    setMode("attack", tick);
  }

  /** The target went out of sight. The bot guesses where it went from its last walk direction. */
  function loseSight(world: BotWorld): void {
    visible = false;
    holdSeconds = between(reaction.holdSeconds, roll());
    release();
    const enemy = world.players.find((player) => player.id === target);
    if (!enemy || !lastSeen) return;
    const from = nearNode(world.nav, lastSeen);
    const guess = {
      x: lastSeen.x + enemy.vx * reaction.guessSeconds,
      y: lastSeen.y,
      z: lastSeen.z + enemy.vz * reaction.guessSeconds,
    };
    const to = world.nav.nodeAt(guess.x, guess.y, guess.z);
    if (from >= 0 && to >= 0 && world.nav.canWalkStraight(from, to)) lastSeen = world.nav.position(to);
  }

  /** The walkable places in rings around a center. */
  function placesAround(world: BotWorld, center: Point, radii: readonly number[], count: number): { node: number; place: Point }[] {
    const turn = roll() * Math.PI * 2;
    const places: { node: number; place: Point }[] = [];
    for (const radius of radii) {
      for (let i = 0; i < count; i += 1) {
        const angle = turn + (Math.PI * 2 * i) / count;
        const node = world.nav.nodeAt(center.x + Math.cos(angle) * radius, center.y, center.z + Math.sin(angle) * radius);
        if (node >= 0) places.push({ node, place: world.nav.position(node) });
      }
    }
    return places;
  }

  const eyeAt = (place: Point, crouch = 0): Vec3 => eyePosition({ ...place, crouch });

  /** Tells if another bot stands near a place, or between the place and the enemy. */
  function crowded(world: BotWorld, place: Point, enemy: Point): boolean {
    const length = flat(place, enemy) || 1;
    return world.players.some((other) => {
      if (other.id === id || !other.alive || !world.isBot(other.id) || Math.abs(other.y - place.y) > movement.height) return false;
      if (flat(place, other) < combat.allyMeters) return true;
      const along = ((other.x - place.x) * (enemy.x - place.x) + (other.z - place.z) * (enemy.z - place.z)) / length;
      const off = Math.abs((other.x - place.x) * (enemy.z - place.z) - (other.z - place.z) * (enemy.x - place.x)) / length;
      return along > 0 && along < length && off < 0.9;
    });
  }

  /**
   * Chooses a firing place near the bot: it sees the enemy, has a good distance, has a corner or a low wall near,
   * and no other bot in the way. Gives `undefined` when the bot already stands well.
   */
  function chooseStand(self: PlayerState, enemy: PlayerState, world: BotWorld, leave: boolean): Point | undefined {
    const { level, nav } = world;
    const here = nearNode(nav, self);
    if (here < 0) return undefined;
    const chest = visiblePoints(enemy)[1]!;
    const enemyEye = eyePosition(enemy);
    const rate = (place: Point) => {
      const distance = flat(place, enemy);
      const [nearest, farthest] = combat.preferMeters as [number, number];
      let score = -0.5 * Math.max(0, nearest - distance, distance - farthest) - 0.15 * flat(self, place);
      if (crowded(world, place, enemy)) score -= 3;
      // A step to one side hides the bot.
      const side = { x: -(enemy.z - place.z) / (distance || 1), z: (enemy.x - place.x) / (distance || 1) };
      const corner = [-1, 1].some((sign) => {
        const node = nav.nodeAt(place.x + side.x * sign * 1.2, place.y, place.z + side.z * sign * 1.2);
        return node >= 0 && !canSee(level, enemyEye, eyeAt(nav.position(node)));
      });
      if (corner) score += 1.5;
      if (!canSee(level, enemyEye, eyeAt(place, 1))) score += 1;
      return score;
    };
    let best: Point | undefined;
    // The bot stood here for some seconds. A new place must be almost as good, and not better, or the bot never moves.
    let bestScore = leave || !visible ? -Infinity : rate(self) - combat.stayPenalty;
    for (const { node, place } of placesAround(world, self, combat.standRadii, 10)) {
      if (!inRange(place) || !canSee(level, eyeAt(place), chest) || !canSee(level, gunAt(place, enemy), chest) || !nav.canWalkStraight(here, node)) continue;
      const score = rate(place);
      if (score > bestScore) {
        best = place;
        bestScore = score;
      }
    }
    return best;
  }

  /** Chooses the nearest place where the enemy does not see the bot, standing or crouched behind a low wall. */
  function chooseCover(self: PlayerState, enemy: PlayerState, world: BotWorld): { place: Point; crouch: boolean } | undefined {
    const { level, nav } = world;
    const here = nearNode(nav, self);
    if (here < 0) return undefined;
    const enemyEye = eyePosition(enemy);
    let best: { place: Point; crouch: boolean } | undefined;
    let bestCost = Infinity;
    for (const { node, place } of placesAround(world, self, combat.coverRadii, 12)) {
      // The way to the cover must not go to the enemy.
      const cost = flat(self, place) + 0.7 * Math.max(0, flat(self, enemy) - flat(place, enemy)) + (crowded(world, place, enemy) ? 3 : 0);
      if (cost >= bestCost || !inRange(place)) continue;
      const crouch = canSee(level, enemyEye, eyeAt(place));
      if (crouch && canSee(level, enemyEye, eyeAt(place, 1))) continue;
      if (!nav.canWalkStraight(here, node)) continue;
      best = { place, crouch };
      bestCost = cost;
    }
    return best;
  }

  function hide(self: PlayerState, enemy: PlayerState, world: BotWorld): void {
    const found = chooseCover(self, enemy, world);
    if (!found) return;
    cover = { ...found, giveUpTick: world.tick + secondsToTicks(combat.moveSeconds) };
    stand = undefined;
    release();
    world.remark(id, "hide");
  }

  /** Gives the direction to walk to reach a place, in world space, or `undefined` at the place. */
  function walkToward(self: PlayerState, goal: Point, world: BotWorld): { x: number; z: number } | undefined {
    const { nav } = world;
    const here = nearNode(nav, self);
    const goalNode = nearNode(nav, goal);
    if (flat(self, goal) < navigation.waypointReachMeters && Math.abs(self.y - goal.y) < 1) return undefined;
    if (here < 0 || goalNode < 0) {
      const distance = flat(self, goal) || 1;
      return { x: (goal.x - self.x) / distance, z: (goal.z - self.z) / distance };
    }
    if (goalNode !== pathGoal || world.tick >= repathTick || pathIndex >= path.length) {
      // A hunt can cross the full level. Its route is ready, so the bot does not search for a path.
      path = route && goal === route.place ? nav.follow(here, route.distances) : (nav.findPath(here, goalNode) ?? []);
      pathIndex = 0;
      pathGoal = goalNode;
      repathTick = world.tick + secondsToTicks(navigation.repathSeconds) + (id % 7);
    }
    if (path.length === 0) return undefined;
    // Skip to the farthest node of the next few that the bot can walk to in a straight line.
    const last = Math.min(path.length - 1, pathIndex + navigation.lookAheadNodes);
    let aimNode = path[Math.min(pathIndex, path.length - 1)]!;
    for (let index = last; index > pathIndex; index -= 1) {
      if (nav.canWalkStraight(here, path[index]!)) {
        aimNode = path[index]!;
        pathIndex = index;
        break;
      }
    }
    const point = nav.position(aimNode);
    if (flat(self, point) < navigation.waypointReachMeters) pathIndex = Math.min(path.length - 1, pathIndex + 1);
    const distance = flat(self, point);
    if (distance < 1e-3) return undefined;
    return { x: (point.x - self.x) / distance, z: (point.z - self.z) / distance };
  }

  /** Turns a world direction into the move axes of the input for the current view. */
  function moveAxes(direction: { x: number; z: number } | undefined, scale: number) {
    if (!direction) return { moveForward: 0, moveRight: 0 };
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    return {
      moveForward: clamp((direction.x * -sin + direction.z * -cos) * scale, -1, 1),
      moveRight: clamp((direction.x * cos + direction.z * -sin) * scale, -1, 1),
    };
  }

  /** Turns the view: fast at a large angle, slower near the end, so it does not stop with a jerk. */
  function turn(wantYaw: number, wantPitch: number, speed: number): void {
    const largest = aim.turnRadiansPerSecond * speed * TICK_SECONDS;
    const ease = aim.turnEasePerSecond * TICK_SECONDS;
    const ahead = wrapAngle(wantYaw - yaw);
    yaw = wrapAngle(yaw + clamp(ahead * ease, -largest, largest));
    pitch = clamp(pitch + clamp((wantPitch - pitch) * ease, -largest, largest), -movement.maxPitch, movement.maxPitch);
  }

  /** Holds the gun on the height of a standing chest at a place. */
  function watch(self: PlayerState, place: Point, speed: number): void {
    const eye = eyePosition(self);
    const distance = Math.hypot(place.x - eye[0], place.z - eye[2]);
    if (distance < 0.5) return;
    turn(yawTo(self, place), Math.atan2(place.y + aim.chestHeight - eye[1], distance), speed);
  }

  function aimAt(self: PlayerState, enemy: PlayerState): { onTarget: boolean } {
    const eye = eyePosition(self);
    const scale = 1 + (movement.crouch.hitZoneScale - 1) * enemy.crouch;
    const height = ((aimHead && seen.head) || !seen.chest ? aim.headHeight : aim.chestHeight) * scale;
    const dx = enemy.x - eye[0];
    const dz = enemy.z - eye[2];
    const drift = Math.min(1, aim.driftPerSecond * TICK_SECONDS);
    error = {
      yaw: error.yaw + (wantedError.yaw - error.yaw) * drift,
      pitch: error.pitch + (wantedError.pitch - error.pitch) * drift,
    };
    const wantYaw = Math.atan2(-dx, -dz) + error.yaw;
    const wantPitch = Math.atan2(enemy.y + height - eye[1], Math.hypot(dx, dz)) + error.pitch;
    turn(wantYaw, wantPitch, 1);
    const off = Math.hypot(wrapAngle(wantYaw - yaw), wantPitch - pitch);
    return { onTarget: off <= aim.fireWithinDegrees * DEGREES };
  }

  /** The gun of a body at a place that looks at the target. */
  function gunAt(place: Point, enemy: Point): Vec3 {
    const eye = eyeAt(place);
    const side = yawTo(place, enemy);
    return [eye[0] + Math.cos(side) * GUN_SIDE_METERS, eye[1], eye[2] - Math.sin(side) * GUN_SIDE_METERS];
  }

  /** Tells if the gun has a free line to a part of the target that the bot sees. */
  function gunIsFree(self: Point, enemy: PlayerState, level: Level): boolean {
    const [head, chest] = visiblePoints(enemy) as [Vec3, Vec3];
    return canSee(level, gunAt(self, enemy), seen.chest ? chest : head);
  }

  /** Tells if a shot in the view direction of now goes into a wall right in front of the bot. */
  function wallInFront(self: PlayerState, enemy: PlayerState, level: Level): boolean {
    const near = Math.min(NEAR_WALL_METERS, flat(self, enemy) / 2);
    return raycastLevel(level, eyePosition(self), directionFrom(yaw, pitch), near) !== undefined;
  }

  /** A new aim error for the next shot: smaller after a long look, larger at a moving target. */
  function rollError(self: PlayerState, enemy: PlayerState, tick: number, shotsLeft = self.ammo): void {
    const settle = clamp(seconds(tick, seenSinceTick) / aim.settleSeconds, 0, 1);
    // The speed of the target across the view of the bot.
    const sideSpeed = Math.abs(enemy.vx * Math.cos(yaw) - enemy.vz * Math.sin(yaw));
    const size =
      (aim.startErrorDegrees + (aim.settledErrorDegrees - aim.startErrorDegrees) * settle +
        aim.moveErrorDegreesPerMeterPerSecond * sideSpeed) *
      DEGREES;
    // A weapon with a shot pattern (`botAim` in weapons.json): the first shots of a magazine go wide, the others are exact.
    const weapon = getWeapon(self.weapon);
    const pattern = weapon.botAim;
    const shot = (weapon.magazine - shotsLeft + weapon.magazine) % weapon.magazine;
    if (pattern && shot < pattern.wideShots) {
      // A wide shot goes past the target on one side, so the player hears and sees it and is not hit.
      const wide = between(pattern.wideDegrees, roll()) * DEGREES;
      wantedError = { yaw: roll() < 0.5 ? -wide : wide, pitch: wide * 0.2 * (roll() * 2 - 1) };
      aimHead = false;
      return;
    }
    const radius = size * (pattern?.exactShare ?? 1) * Math.sqrt(roll());
    const angle = Math.PI * 2 * roll();
    wantedError = { yaw: radius * Math.cos(angle), pitch: radius * Math.sin(angle) * 0.7 };
    aimHead = roll() < aim.headShare;
  }

  /** Walks to a place and keeps the view free for something else. */
  function stepTo(self: PlayerState, place: Point, world: BotWorld, scale: number) {
    const direction = walkToward(self, place, world);
    return { arrived: direction === undefined, ...moveAxes(direction, scale) };
  }

  const still = { moveForward: 0, moveRight: 0 };

  /** Fights a target. The bot walks to a firing place, stands there and shoots. It does not shoot while it walks. */
  function fight(self: PlayerState, enemy: PlayerState, world: BotWorld): { fire: boolean; reload: boolean; crouch: boolean; run?: boolean; moveForward: number; moveRight: number } {
    const { tick } = world;
    const weapon = getWeapon(self.weapon);

    if (cover) {
      if (cover.until === undefined) {
        // On the way. At the end of `moveSeconds` the bot stops where it is.
        watch(self, visible ? enemy : lastSeen!, 1);
        const step = stepTo(self, cover.place, world, 1);
        if (!step.arrived && tick < cover.giveUpTick) return { fire: false, reload: false, crouch: false, run: combat.runToStand, ...step };
        cover.until = tick + secondsToTicks(between(combat.coverSeconds, roll()));
      }
      watch(self, lastSeen!, 1);
      // The cover ends early when the player comes around the corner.
      const found = visible && !cover.crouch;
      if (!found && (tick < cover.until || self.reloadTicks > 0)) {
        return { fire: false, reload: self.ammo < weapon.magazine, crouch: cover.crouch, ...still };
      }
      cover = undefined;
      // The time in cover does not count as a lost target.
      lastSeenTick = tick;
      standUntil = tick + secondsToTicks(between(combat.standSeconds, roll()));
      // Step out to a place that sees the last place of the target.
      if (!visible) {
        stand = chooseStand(self, { ...enemy, ...lastSeen! }, world, true);
        if (stand) standUntil = tick + secondsToTicks(combat.moveSeconds);
      }
    }

    if (!visible) {
      // The target is out of sight for a moment: hold the gun on its last place. A walk to a firing place goes on.
      watch(self, lastSeen!, 1);
      if (stand) {
        const step = stepTo(self, stand, world, 0.8);
        if (!step.arrived && tick < standUntil) return { fire: false, reload: false, crouch: false, ...step };
        stand = undefined;
      }
      return { fire: false, reload: self.ammo < weapon.magazine / 2, crouch: false, ...still };
    }

    const { onTarget } = aimAt(self, enemy);
    if (self.health <= combat.retreatHealth && retreats < combat.retreatsPerFight && (retreats === 0 || tick >= standUntil)) {
      retreats += 1;
      hide(self, enemy, world);
    } else if (self.reloadTicks > 0 && stand === undefined) {
      hide(self, enemy, world);
    }
    if (cover) return { fire: false, reload: false, crouch: false, ...still };

    const distance = flat(self, enemy);
    if (stand === undefined && tick >= standUntil) {
      stand = chooseStand(self, enemy, world, false);
      standUntil = tick + secondsToTicks(stand ? combat.moveSeconds : between(combat.standSeconds, roll()));
    }
    if (stand) {
      const step = stepTo(self, stand, world, 1);
      if (!step.arrived && tick < standUntil) return { fire: false, reload: false, crouch: false, run: combat.runToStand, ...step };
      stand = undefined;
      standUntil = tick + secondsToTicks(between(combat.standSeconds, roll()));
    }

    let fire = false;
    const ready = tick >= fireFromTick && tick >= nextShotTick && self.reloadTicks === 0 && self.cooldownTicks === 0;
    const behindCorner = ready && onTarget && !gunIsFree(self, enemy, world.level);
    if (behindCorner || (ready && onTarget && wallInFront(self, enemy, world.level))) {
      // The shot would hit the wall beside the bot. Another bot may shoot, and this one steps out of its corner.
      release();
      nextShotTick = tick + secondsToTicks(BLOCKED_SECONDS);
      rollError(self, enemy, tick);
      if (behindCorner) {
        stand = chooseStand(self, enemy, world, true) ?? { x: enemy.x, y: enemy.y, z: enemy.z };
        standUntil = tick + secondsToTicks(combat.moveSeconds);
      }
      return { fire: false, reload: false, crouch: false, ...still };
    }
    const allowed = ready && onTarget && world.mayFire(id, enemy.id);
    if (ready && onTarget && !allowed && hadTurn) {
      // Its turn to shoot is over. The bot changes its place while another bot shoots.
      hadTurn = false;
      standUntil = tick;
      if (combat.hideAfterTurn) hide(self, enemy, world);
    }
    if (allowed) {
      fire = true;
      hadTurn = true;
      burstLeft -= 1;
      if (burstLeft <= 0) {
        burstLeft = Math.round(between(aim.burstShots, roll()));
        nextShotTick = tick + secondsToTicks(between(aim.shotPauseSeconds, roll()));
      } else {
        nextShotTick = tick + secondsToTicks(1 / weapon.shotsPerSecond);
      }
      // The sim takes the round of this shot after `think`.
      rollError(self, enemy, tick, self.ammo - 1);
    }
    // The player comes very near: step back, and keep shooting.
    const direction = { x: (self.x - enemy.x) / (distance || 1), z: (self.z - enemy.z) / (distance || 1) };
    const room = world.nav.nodeAt(self.x + direction.x * 1.2, self.y, self.z + direction.z * 1.2) >= 0;
    const back = distance < combat.backOffMeters && room ? moveAxes(direction, 0.6) : still;
    return { fire, reload: false, crouch: false, ...back };
  }

  /** The place from which the second hunter looks at the last place of the target: from another side than the bot now. */
  function chooseFlank(self: PlayerState, place: Point, world: BotWorld): Point {
    const { nav, level } = world;
    const here = nearNode(nav, self);
    const bearing = yawTo(place, self);
    let best = place;
    let bestScore = 0;
    for (const { node, place: side } of placesAround(world, place, [5, 8], 8)) {
      if (!canSee(level, eyeAt(side), eyeAt(place))) continue;
      const length = (nav.findPath(here, node)?.length ?? Infinity) * nav.cell;
      const score = Math.min(2, Math.abs(wrapAngle(yawTo(place, side) - bearing))) - 0.05 * length;
      if (score > bestScore) {
        best = side;
        bestScore = score;
      }
    }
    return best;
  }

  /** The next place to look into: hidden from here, near the last place of the target, and not searched before. */
  function chooseSearchPlace(self: PlayerState, center: Point, world: BotWorld): Point | undefined {
    const { nav, level } = world;
    const here = nearNode(nav, self);
    let best: Point | undefined;
    let bestCost = Infinity;
    for (const { node, place } of placesAround(world, center, [3, 6, 9], 10)) {
      if (!inRange(place) || searched.some((old) => flat(old, place) < 3)) continue;
      if (flat(self, place) + 0.5 * flat(center, place) >= bestCost) continue;
      if (canSee(level, eyePosition(self), eyeAt(place, 1))) continue;
      const length = (nav.findPath(here, node, 1500)?.length ?? Infinity) * nav.cell;
      const cost = length + 0.5 * flat(center, place);
      if (length < 18 && cost < bestCost) {
        best = place;
        bestCost = cost;
      }
    }
    return best;
  }

  /** Adds a push away from other bodies near a moving bot, so bots do not walk into each other. */
  function avoid(self: PlayerState, axes: { moveForward: number; moveRight: number }, world: BotWorld) {
    if (axes.moveForward === 0 && axes.moveRight === 0) return axes;
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    // Local axes to a world direction (the inverse of moveAxes).
    let x = -sin * axes.moveForward + cos * axes.moveRight;
    let z = -cos * axes.moveForward - sin * axes.moveRight;
    const size = Math.hypot(x, z);
    for (const other of world.players) {
      if (other.id === id || !other.alive || Math.abs(other.y - self.y) > movement.height) continue;
      const dx = self.x - other.x;
      const dz = self.z - other.z;
      const distance = Math.hypot(dx, dz);
      if (distance >= spacing.avoidMeters || distance < 1e-6) continue;
      const push = (spacing.avoidWeight * size * (spacing.avoidMeters - distance)) / spacing.avoidMeters / distance;
      x += dx * push;
      z += dz * push;
    }
    const length = Math.hypot(x, z);
    if (length < 1e-6) return { moveForward: 0, moveRight: 0 };
    return moveAxes({ x: (x / length) * size, z: (z / length) * size }, 1);
  }

  /** Moves the axes toward the wanted axes at `steerPerSecond`. */
  function smooth(wanted: { moveForward: number; moveRight: number }) {
    const step = navigation.steerPerSecond * TICK_SECONDS;
    steer = {
      moveForward: approach(steer.moveForward, wanted.moveForward, step),
      moveRight: approach(steer.moveRight, wanted.moveRight, step),
    };
    return steer;
  }

  function wander(self: PlayerState, goal: Point, world: BotWorld, faceMove: boolean, speed = 1) {
    const direction = walkToward(self, goal, world);
    if (direction && faceMove) {
      turn(Math.atan2(-direction.x, -direction.z), 0, 0.6);
    }
    return { arrived: direction === undefined, ...moveAxes(direction, speed) };
  }

  return {
    get mode() {
      return mode;
    },
    get target() {
      return target;
    },
    think(self, world) {
      const { tick } = world;
      release = () => world.releaseFire(id);
      if ((tick + id) % senses.thinkEveryTicks === 0) {
        const enemy = look(self, world);
        if (enemy) {
          spot(self, enemy, world);
          world.shout(self, enemy.id, lastSeen!);
        } else if (visible) {
          loseSight(world);
        }
      }
      if (news && tick >= news.tick) {
        const { act } = news;
        news = undefined;
        if (!visible) act();
      }
      if (mode === "attack" && !visible && !cover && seconds(tick, lastSeenTick) > holdSeconds) setMode("chase", tick);
      if (lastSeen && mode !== "guard" && mode !== "attack" && seconds(tick, lastSeenTick) > senses.forgetSeconds) {
        lastSeen = undefined;
        target = undefined;
        setMode("guard", tick);
        world.remark(id, "giveup");
      }

      let fire = false;
      let axes = still;
      let run = false;
      let crouch = false;
      let reload = self.ammo < getWeapon(self.weapon).magazine * (mode === "chase" ? 0.5 : 1);
      const enemy = target === undefined ? undefined : world.players.find((player) => player.id === target);
      if (mode === "attack" && enemy?.alive) {
        ({ fire, reload, crouch, run = false, ...axes } = fight(self, enemy, world));
      } else if (mode === "attack") {
        // The target is down or left the match.
        target = undefined;
        visible = false;
        setMode("guard", tick);
      } else if (mode === "chase" && lastSeen) {
        const hunter = inRange(lastSeen) ? world.mayHunt(id, target) : undefined;
        if (hunter === undefined) {
          // Two others go, or the place is too far from the post. This bot stays and watches the place.
          watch(self, lastSeen, 0.6);
        } else {
          const led = route && lastSeen === route.place ? route : undefined;
          if (hunter > 0 && !led) flank ??= chooseFlank(self, lastSeen, world);
          const goal = flank ?? lastSeen;
          const here = led ? nearNode(world.nav, self) : -1;
          const far = (led && here >= 0 ? led.distances[here]! : flat(self, goal)) > combat.runMeters;
          const eye = eyePosition(self);
          // Near the place, the bot walks with its gun on it. Far from it, the bot runs and looks where it goes.
          const aims = !far && canSee(world.level, eye, eyeAt(lastSeen));
          const step = wander(self, goal, world, !aims, far ? 1 : combat.huntSpeed);
          if (aims) watch(self, lastSeen, 0.6);
          axes = step;
          run = far;
          if (step.arrived) {
            setMode("search", tick);
            world.remark(id, "lose");
          }
        }
      } else if (mode === "suspicious" && interest) {
        const waited = seconds(tick, modeTick);
        if (waited < reaction.suspiciousWaitSeconds) {
          watch(self, interest, 0.5);
        } else if (!inRange(interest) || world.mayHunt(id, target) === undefined) {
          watch(self, interest, 0.5);
          if (waited > reaction.suspiciousWaitSeconds + reaction.searchSeconds) {
            setMode("guard", tick);
            world.remark(id, "giveup");
          }
        } else {
          const step = wander(self, interest, world, true, 0.7);
          axes = step;
          if (step.arrived) {
            lastSeen ??= interest;
            lastSeenTick = tick;
            setMode("search", tick);
          }
        }
      } else if (mode === "search" && lastSeen) {
        // Look into the hidden places near the last place, one after the other. Stop and look around at each one.
        world.mayHunt(id, target);
        if (seconds(tick, modeTick) > reaction.searchSeconds) {
          target = undefined;
          lastSeen = undefined;
          setMode("guard", tick);
          world.remark(id, "giveup");
        } else if (searchPlace) {
          const step = wander(self, searchPlace, world, true, combat.huntSpeed);
          axes = step;
          if (step.arrived) {
            searched.push(searchPlace);
            searchPlace = undefined;
            lookUntil = 0;
          }
        } else {
          if (lookUntil === 0) {
            lookUntil = tick + secondsToTicks(reaction.lookSeconds);
            glance = yaw;
          }
          const part = 1 - (lookUntil - tick) / secondsToTicks(reaction.lookSeconds);
          turn(glance + Math.sin(part * Math.PI * 2) * 0.9, 0, 0.5);
          if (tick >= lookUntil) {
            searchPlace = chooseSearchPlace(self, lastSeen, world);
            lookUntil = 0;
          }
        }
      } else {
        setMode("guard", tick);
        const step = wander(self, home, world, true, 0.6);
        axes = step;
        if (step.arrived) {
          if (tick >= glanceUntil) {
            glance = post.yaw + (roll() - 0.5) * 1.4;
            glanceUntil = tick + secondsToTicks(between(reaction.glanceSeconds, roll()));
          }
          turn(glance, 0, 0.25);
        }
      }

      axes = smooth(avoid(self, axes, world));

      // A bot that does not move while it walks is stuck: it jumps.
      const moving = axes.moveForward !== 0 || axes.moveRight !== 0;
      const moved = Math.hypot(self.x - lastPosition.x, self.z - lastPosition.z);
      stuckTicks = moving && moved < 0.01 ? stuckTicks + 1 : 0;
      lastPosition = { x: self.x, y: self.y, z: self.z };
      const jump = stuckTicks > secondsToTicks(navigation.stuckSeconds) && stuckTicks % 30 < 3;
      if (stuckTicks > secondsToTicks(navigation.stuckSeconds) * 3) {
        // A path that does not work: find a new one.
        repathTick = tick;
        stuckTicks = 0;
      }

      return {
        sequence: tick,
        ...axes,
        yaw,
        pitch,
        jump,
        fire,
        reload,
        run,
        crouch,
        viewTick: tick,
      };
    },
    hearShot(self, shooter, world) {
      if (mode === "attack") return;
      const distance = flat(self, shooter);
      if (distance > senses.hearShotsMeters) return;
      const enemyShot = !world.isBot(shooter.id);
      // A shot of another bot means a fight. A guard goes to look. The other bots already know more.
      if (!enemyShot && mode !== "guard") return;
      // The ear gives the direction well and the distance less well.
      const radius = distance * senses.hearErrorShare * Math.sqrt(roll());
      const angle = Math.PI * 2 * roll();
      const heard = { x: shooter.x + Math.cos(angle) * radius, y: shooter.y, z: shooter.z + Math.sin(angle) * radius };
      const node = nearNode(world.nav, heard);
      const place = node >= 0 ? world.nav.position(node) : { x: shooter.x, y: shooter.y, z: shooter.z };
      learn(world, () => {
        interest = place;
        if (enemyShot) {
          target = shooter.id;
          lastSeen = place;
          lastSeenTick = world.tick;
        }
        if (mode === "guard") {
          setMode("suspicious", world.tick);
          world.remark(id, "hear");
        } else if (mode === "search") {
          setMode("chase", world.tick);
        }
      });
    },
    hearSplash(self, player, world) {
      // Only a guard reacts. A bot in a fight or a chase already has a target.
      if (mode !== "guard") return;
      if (flat(self, player) > senses.hearWaterMeters) return;
      interest = { x: player.x, y: player.y, z: player.z };
      setMode("suspicious", world.tick);
      world.remark(id, "hear");
    },
    hearSteps(self, player, world) {
      if (mode !== "guard" || flat(self, player) > senses.hearRunMeters) return;
      // A wall or a floor between them stops the noise of steps.
      const from = eyePosition(self);
      const to = eyePosition(player);
      const line: [number, number, number] = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
      const length = Math.hypot(...line);
      if (length > 1e-6 && raycastLevel(world.level, from, [line[0] / length, line[1] / length, line[2] / length], length) !== undefined) return;
      interest = { x: player.x, y: player.y, z: player.z };
      setMode("suspicious", world.tick);
      world.remark(id, "hear");
    },
    hurt(self, attacker, world) {
      // A hit tells where the shot came from. The bot turns at its normal rate and fights.
      target = attacker.id;
      lastSeen = { x: attacker.x, y: attacker.y, z: attacker.z };
      lastSeenTick = world.tick;
      release = () => world.releaseFire(id);
      if (mode !== "attack") {
        setMode("chase", world.tick);
      } else if (!cover && !stand && attacker.alive) {
        // A bot that stands in the fire looks stupid: it goes to another place.
        stand = chooseStand(self, attacker, world, true);
        if (stand) standUntil = world.tick + secondsToTicks(combat.moveSeconds);
      }
    },
    alarm(enemy, place, world) {
      if (mode === "attack") return;
      if (mode === "chase" && target === enemy) {
        // The bot already goes there. It only gets the new place.
        lastSeen = place;
        lastSeenTick = world.tick;
        return;
      }
      learn(world, () => {
        target = enemy;
        lastSeen = place;
        lastSeenTick = world.tick;
        setMode("chase", world.tick);
      });
    },
    track(enemy, next, world) {
      if (mode === "attack") return;
      route = next;
      sent = true;
      target = enemy;
      lastSeen = next.place;
      lastSeenTick = world.tick;
      flank = undefined;
      setMode("chase", world.tick);
    },
  };

  /** Reacts to a sound after a moment. A sound during this moment does not start it again. */
  function learn(world: BotWorld, act: () => void): void {
    news = { tick: news?.tick ?? world.tick + secondsToTicks(between(reaction.hearSeconds, roll())), act };
  }
}
