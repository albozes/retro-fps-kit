// Plays a Breach mission with a scripted player, so the difficulty is a number and not a guess.
// The player walks the critical path to the target zone and fights each guard that it sees.
// Run: node tools/bots/mission.ts [level] [runs] [profile] [difficulty]   (defaults: the first mission, 20 trackpad normal)
// Profiles: see PROFILES. "trackpad" and "touch" model an average human, "expert" is the old script.
// Environment: VERBOSE=1 prints each death, HITS=1 prints each hit on the player.
// LEVEL_FILE=<path> reads the level from a file, for example a committed version while a map session edits the level.
// A run is a success only when the player reaches the target zone without a death.
// Then the player stays in the target zone until all guards are down: the clean-up phase (`cleanup` in modes.json).
import { readFileSync } from "node:fs";
import {
  DEFAULT_CHARACTER,
  DEFAULT_DIFFICULTY,
  DEFAULT_LEVEL,
  MISSION_MODE,
  OPERATE,
  TICK_RATE,
  TICK_SECONDS,
  buildNavGrid,
  checkLevel,
  canSee,
  createMatchHost,
  difficultyIds,
  eyePosition,
  getCharacter,
  getLevel,
  getMode,
  getWeapon,
  hash01,
  levelIds,
  hasDifficulty,
  objectInReach,
  objectKind,
  objectLevel,
} from "../../packages/sim/src/index.ts";
import type { LevelGoal, LevelObject, PlayerState, ServerMessage } from "../../packages/sim/src/index.ts";
import { PROTOCOL_VERSION } from "../../packages/sim/src/protocol.ts";

interface Profile {
  /** The time from the first sight of a guard to the first shot at it, in seconds (a random value in the range). */
  readonly reactionSeconds: readonly [number, number];
  /** How fast the view turns to a target. A trackpad turns slowly. */
  readonly turnRadiansPerSecond: number;
  /** The radius of the aim error disc of each shot. */
  readonly aimDegrees: number;
  /** The player fires when the view is this near to the aim point. */
  readonly fireWithinDegrees: number;
  /** The share of lives in which the player backs off into cover when hurt. */
  readonly coverChance: number;
  /** Health under which a player that uses cover backs off. */
  readonly coverBelowHealth: number;
}

const PROFILES: Record<string, Profile> = {
  expert: { reactionSeconds: [0.1, 0.1], turnRadiansPerSecond: 7, aimDegrees: 1.2, fireWithinDegrees: 0.6, coverChance: 0, coverBelowHealth: 0 },
  trackpad: { reactionSeconds: [0.35, 0.45], turnRadiansPerSecond: 2.6, aimDegrees: 2.6, fireWithinDegrees: 2, coverChance: 0.4, coverBelowHealth: 50 },
  touch: { reactionSeconds: [0.4, 0.5], turnRadiansPerSecond: 2.2, aimDegrees: 3.2, fireWithinDegrees: 2.5, coverChance: 0.4, coverBelowHealth: 50 },
};

/** Without a level: the first one with a target zone and guards. */
const firstMission = levelIds().find((id) => getLevel(id).targets?.length && getLevel(id).enemies?.some(({ action }) => action === undefined));
const levelId = process.argv[2] ?? firstMission ?? DEFAULT_LEVEL;
const runs = Number(process.argv[3] ?? 20);
const profileName = process.argv[4] ?? "trackpad";
const profile = PROFILES[profileName];
const difficulty = process.argv[5] ?? DEFAULT_DIFFICULTY;
if (!hasDifficulty(difficulty)) throw new Error(`Unknown difficulty "${difficulty}". Use one of: ${difficultyIds().join(", ")}.`);
if (!profile) throw new Error(`Unknown profile "${profileName}". Use one of: ${Object.keys(PROFILES).join(", ")}.`);
const wholeLevel = process.env.LEVEL_FILE ? checkLevel(JSON.parse(readFileSync(process.env.LEVEL_FILE, "utf8"))) : getLevel(levelId);
// This player fights and opens doors, but it uses no tools. So a machine that needs a tool counts as done from the start.
const machines = new Set((wholeLevel.objects ?? []).filter(({ kind }) => objectKind(kind).accepts !== OPERATE).map(({ id }) => id));
const goals = wholeLevel.goals?.flatMap((entry): LevelGoal[] => {
  if (entry.type !== "done") return [entry];
  const objects = entry.objects.filter((id) => !machines.has(id));
  return objects.length ? [{ ...entry, objects }] : [];
});
/** How many of the other needs are left, when some of them are done from the start. */
const openNeeds = ({ needs = [], needsAny }: LevelObject): { needsAny?: number } => {
  if (needsAny === undefined) return {};
  const left = needs.filter((id) => !machines.has(id)).length;
  const open = needsAny - (needs.length - left);
  return { ...(open > 0 ? { needsAny: open } : { needs: [], needsAny: undefined }) };
};
const level = machines.size
  ? {
      ...wholeLevel,
      objects: wholeLevel.objects!.filter(({ id }) => !machines.has(id)).map((thing) => ({ ...thing, needs: thing.needs?.filter((id) => !machines.has(id)) ?? [], ...openNeeds(thing) })),
      ...(goals ? { goals } : {}),
    }
  : wholeLevel;
if (machines.size) console.log(`Done from the start, because the player here uses no tools: ${[...machines].join(", ")}.`);
/** The health that comes back by itself: up to `upToShare` of the full health, or nothing. This player looks for no first aid kit. */
const recovery = getMode(MISSION_MODE!).regenerate;
const fullHealth = getCharacter(DEFAULT_CHARACTER).health;
const healsTo = recovery ? fullHealth * (recovery.upToShare ?? 1) : 0;
/** It leaves its cover at this health. */
const healed = healsTo * 0.95;
const coverBelow = Math.min(profile.coverBelowHealth, healsTo * 0.6);

/** This player picks nothing up. When its start weapon does no damage, it has the first weapon of the level that does. */
const shoots = (id: string) => getWeapon(id).damage > 0;
const gun = shoots(getCharacter(DEFAULT_CHARACTER).weapon) ? undefined : level.weaponSpots?.find(({ weapon }) => shoots(weapon))?.weapon;
const nav = buildNavGrid(level);
const zone = level.targets?.[0];
if (!zone) throw new Error(`The level "${levelId}" has no target zone.`);
const goal = nav.nodeAt((zone.min[0] + zone.max[0]) / 2, zone.min[1] + 0.05, (zone.min[2] + zone.max[2]) / 2);
const inZone = (p: PlayerState) =>
  p.x >= zone.min[0] && p.x <= zone.max[0] && p.z >= zone.min[2] && p.z <= zone.max[2] && p.y >= zone.min[1] - 0.1;
const DEG = Math.PI / 180;
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

type Snapshot = Extract<ServerMessage, { type: "snapshot" }>;

/** The walk grid cell of the player. Close to a wall, the body can stand where the grid has no cell: then the nearest cell. */
function nearestNode(p: { x: number; y: number; z: number }): number {
  const here = nav.nodeAt(p.x, p.y, p.z);
  if (here >= 0) return here;
  for (let ring = 1; ring <= 3; ring += 1) {
    for (let i = 0; i < 8 * ring; i += 1) {
      const angle = (Math.PI * 2 * i) / (8 * ring);
      const node = nav.nodeAt(p.x + Math.cos(angle) * nav.cell * ring, p.y, p.z + Math.sin(angle) * nav.cell * ring);
      if (node >= 0) return node;
    }
  }
  return -1;
}

function playOnce(run: number) {
  const host = createMatchHost(level, MISSION_MODE!, difficulty, { ammo: "endless" });
  let deliver: (message: unknown) => void = () => {};
  let snapshot: Snapshot | undefined;
  const solid = objectLevel(level);
  host.connect({
    send: (message) => {
      if (message.type === "snapshot") {
        snapshot = message;
        solid.place(message.objects ?? []);
      }
    },
    close: () => {},
    onMessage: (listener) => (deliver = listener),
    onClose: () => {},
  });
  deliver({ type: "join", version: PROTOCOL_VERSION, ...(gun === undefined ? {} : { weapon: gun }) });
  host.advance(TICK_SECONDS * 2);

  let random = 0;
  const roll = () => hash01(run * 7919 + 13, (random += 1));
  let sequence = 0;
  let deaths = 0;
  let shots = 0;
  let hits = 0;
  let wasAlive = true;
  let path: number[] = [];
  let pathFrom = -1;
  let yaw = snapshot!.you.yaw;
  let pitch = 0;
  let error = { yaw: 0, pitch: 0 };
  let lastShot = 0;
  let stuck = 0;
  let last = { x: 0, z: 0 };
  // Reaction: the player shoots at a target only after it has seen it for a moment.
  let targetId = -1;
  let fireFrom = 0;
  // Cover: a trail of recent places. A hurt player walks back along it until no guard sees it, then heals.
  let usesCover = roll() < profile!.coverChance;
  let trail: { x: number; z: number }[] = [];
  let cover: "none" | "back" | "heal" = "none";
  let readTick = -1;
  // A fight: from the first hit on the player at full health to full health again, or 10 seconds without a hit, or a death.
  let fight: { last: number; first: number; hits: number } | undefined;
  const fights: { hits: number; deathSeconds?: number }[] = [];
  const deadBots = new Set<number>();
  const limit = 15 * 60 * TICK_RATE;
  /** The result at the first step into the target zone. */
  let reached: { seconds: number; deaths: number; kills: number; leftovers: number; shots: number; hits: number; fights: typeof fights; fallen: number[] } | undefined;
  // Where the guards fall: the straight distance from the post.
  const posts = new Map(snapshot!.others.map((other) => [other.id, { x: other.x, z: other.z }]));
  const fallen = new Map<number, number>();
  const left = () => snapshot!.others.filter((other) => other.alive).length;
  for (let tick = 0; tick < limit; tick += 1) {
    const you = snapshot!.you;
    // A snapshot covers two ticks. Read its events once.
    const fresh = snapshot!.tick !== readTick;
    readTick = snapshot!.tick;
    if (fresh) {
      for (const event of snapshot!.events) {
        if (event.type === "hit" && event.attacker === you.id) hits += 1;
        if (event.type === "hit" && event.victim === you.id) {
          fight ??= { first: tick, last: tick, hits: 0 };
          fight.last = tick;
          fight.hits += 1;
          if (event.killed) {
            fights.push({ hits: fight.hits, deathSeconds: (tick - fight.first) / TICK_RATE });
            fight = undefined;
          }
        }
        if (process.env["HITS"] && event.type === "hit" && event.victim === you.id) {
          const shooter = snapshot!.others.find((other) => other.id === event.attacker);
          const distance = shooter ? Math.hypot(shooter.x - you.x, shooter.z - you.z).toFixed(1) : "?";
          console.log(`    hit by ${event.attacker} at ${distance} m, ${event.zone}, ${event.damage}, ${(tick / TICK_RATE).toFixed(2)} s`);
        }
      }
    }
    if (wasAlive && !you.alive) {
      deaths += 1;
      if (process.env["VERBOSE"]) {
        const down = snapshot!.others.filter((other) => !other.alive).length;
        console.log(`  life ${deaths}: down at ${you.x.toFixed(1)}, ${you.z.toFixed(1)}, ${down} guards down, ${(tick / TICK_RATE).toFixed(1)} s`);
      }
    }
    if (!wasAlive && you.alive) {
      // A new life.
      usesCover = roll() < profile!.coverChance;
      trail = [];
      cover = "none";
      targetId = -1;
    }
    wasAlive = you.alive;
    if (fight && you.alive && (you.health >= fullHealth || tick - fight.last > 10 * TICK_RATE)) {
      fights.push({ hits: fight.hits });
      fight = undefined;
    }
    for (const other of snapshot!.others) if (!other.alive) deadBots.add(other.id);
    for (const other of snapshot!.others) {
      const post = posts.get(other.id);
      if (!other.alive && post && !fallen.has(other.id)) fallen.set(other.id, Math.hypot(other.x - post.x, other.z - post.z));
    }
    if (you.alive && inZone(you)) reached ??= { seconds: tick / TICK_RATE, deaths, kills: deadBots.size, leftovers: left(), shots, hits, fights: [...fights], fallen: [...fallen.values()] };
    const cleanSeconds = reached ? tick / TICK_RATE - reached.seconds : 0;
    if (reached && (left() === 0 || cleanSeconds > 300)) {
      return { run, ...reached, done: true, left: left(), cleanSeconds, cleanDeaths: deaths - reached.deaths };
    }

    const eye = eyePosition(you);
    const enemies = snapshot!.others.filter(
      (other) =>
        other.alive && Math.hypot(other.x - you.x, other.z - you.z) < 34 && canSee(solid.level, eye, [other.x, other.y + 1.15, other.z]),
    );
    enemies.sort((a, b) => Math.hypot(a.x - you.x, a.z - you.z) - Math.hypot(b.x - you.x, b.z - you.z));
    let moveForward = 0;
    let fire = false;

    if (usesCover && cover === "none" && you.health < coverBelow && enemies.length > 0) cover = "back";
    if (cover === "back" && enemies.length === 0) cover = "heal";
    if (cover === "heal" && (you.health >= healed || enemies.length > 0)) cover = enemies.length > 0 && you.health < healed ? "back" : "none";

    const target = enemies[0];
    if (cover === "back" && trail.length > 0) {
      // Walk back to the last trail place.
      const place = trail.at(-1)!;
      if (Math.hypot(place.x - you.x, place.z - you.z) < 0.5) trail.pop();
      yaw = Math.atan2(-(place.x - you.x), -(place.z - you.z));
      pitch = 0;
      moveForward = 1;
    } else if (cover === "heal") {
      // Wait out of sight. The health comes back.
    } else if (target) {
      if (target.id !== targetId) {
        targetId = target.id;
        const [low, high] = profile!.reactionSeconds;
        fireFrom = tick + Math.round((low + (high - low) * roll()) * TICK_RATE);
      }
      const dx = target.x - eye[0];
      const dz = target.z - eye[2];
      const wantYaw = Math.atan2(-dx, -dz) + error.yaw;
      const wantPitch = Math.atan2(target.y + 1.15 - eye[1], Math.hypot(dx, dz)) + error.pitch;
      const step = profile!.turnRadiansPerSecond * TICK_SECONDS;
      const turn = wrap(wantYaw - yaw);
      yaw += Math.max(-step, Math.min(step, turn));
      pitch += Math.max(-step, Math.min(step, wantPitch - pitch));
      const near = Math.hypot(wrap(wantYaw - yaw), wantPitch - pitch) < profile!.fireWithinDegrees * DEG;
      if (near && tick >= fireFrom && tick - lastShot > TICK_RATE * 0.42) {
        fire = true;
        shots += 1;
        lastShot = tick;
        const radius = profile!.aimDegrees * DEG * Math.sqrt(roll());
        const angle = Math.PI * 2 * roll();
        error = { yaw: radius * Math.cos(angle), pitch: radius * Math.sin(angle) };
      }
    } else {
      targetId = -1;
      const here = nearestNode(you);
      if (here !== pathFrom || path.length === 0) {
        path = nav.findPath(here, goal, 400_000) ?? [];
        pathFrom = here;
      }
      const next = path[Math.min(path.length - 1, 3)];
      if (next !== undefined) {
        const point = nav.position(next);
        yaw = Math.atan2(-(point.x - you.x), -(point.z - you.z));
        pitch = 0;
        moveForward = 1;
      }
      // The trail for cover: a place every 0.5 m.
      const lastPlace = trail.at(-1);
      if (!lastPlace || Math.hypot(lastPlace.x - you.x, lastPlace.z - you.z) > 0.5) trail.push({ x: you.x, z: you.z });
      if (trail.length > 60) trail.shift();
    }
    stuck = moveForward && Math.hypot(you.x - last.x, you.z - last.z) < 0.005 ? stuck + 1 : 0;
    last = { x: you.x, z: you.z };
    sequence += 1;
    deliver({
      type: "input",
      input: {
        sequence,
        moveRight: 0,
        moveForward,
        yaw,
        pitch,
        jump: stuck > 20,
        fire,
        reload: false,
        run: moveForward === 1 && cover === "none",
        crouch: false,
        interact: tick % 10 === 0 && objectInReach(level, snapshot!.objects, you) !== undefined,
        viewTick: snapshot!.tick,
      },
    });
    host.advance(TICK_SECONDS);
  }
  return { run, seconds: limit / TICK_RATE, deaths, kills: deadBots.size, shots, hits, fights, fallen: [...fallen.values()], done: false, leftovers: 0, left: 0, cleanSeconds: 0, cleanDeaths: 0 };
}

if (gun !== undefined) console.log(`The start weapon does no damage. The player here starts with "${gun}" from the level.`);
const guards = level.enemies?.filter((enemy) => !enemy.action).length ?? 0;
console.log(`${levelId}: ${guards} guards, difficulty ${difficulty}, profile ${profileName} ${JSON.stringify(profile)}`);
const results: ReturnType<typeof playOnce>[] = [];
for (let run = 1; run <= runs; run += 1) {
  const result = playOnce(run);
  results.push(result);
  const hitRate = result.shots > 0 ? Math.round((100 * result.hits) / result.shots) : 0;
  console.log(
    `run ${run}: ${result.done ? "target" : "no target"} in ${result.seconds.toFixed(0)} s, ${result.deaths} deaths, ${result.kills} guards down, hit rate ${hitRate} %, ` +
      `clean-up: ${result.leftovers} leftovers, ${result.left} still there after ${result.cleanSeconds.toFixed(0)} s, ${result.cleanDeaths} deaths`,
  );
}
const share = (test: (r: (typeof results)[number]) => boolean) => Math.round((100 * results.filter(test).length) / results.length);
const times = results.filter((r) => r.done).map((r) => r.seconds).sort((a, b) => a - b);
const shots = results.reduce((sum, r) => sum + r.shots, 0);
const hits = results.reduce((sum, r) => sum + r.hits, 0);
console.log(
  `summary: no death ${share((r) => r.done && r.deaths === 0)} %, at most 1 death ${share((r) => r.done && r.deaths <= 1)} %, ` +
    `target at all ${share((r) => r.done)} %, median time ${times.length ? times[Math.floor(times.length / 2)]!.toFixed(0) : "-"} s, ` +
    `hit rate ${shots ? Math.round((100 * hits) / shots) : 0} %`,
);
const cleaned = results.filter((r) => r.done && r.leftovers > 0);
const cleanTimes = cleaned.map((r) => r.cleanSeconds).sort((a, b) => a - b);
console.log(
  `clean-up: ${cleaned.length} runs with leftovers, all down in ${cleaned.filter((r) => r.left === 0).length}, ` +
    `median ${cleanTimes[Math.floor(cleanTimes.length / 2)]?.toFixed(0) ?? "-"} s, longest ${cleanTimes.at(-1)?.toFixed(0) ?? "-"} s, ` +
    `deaths ${cleaned.reduce((sum, r) => sum + r.cleanDeaths, 0)}`,
);
const falls = results.flatMap((r) => r.fallen);
const farShare = (meters: number) => Math.round((100 * falls.filter((fall) => fall > meters).length) / (falls.length || 1));
console.log(`guards before the target: ${falls.length} fell, ${farShare(6)} % more than 6 m from the post, ${farShare(12)} % more than 12 m, ${farShare(20)} % more than 20 m`);
const allFights = results.flatMap((r) => r.fights);
const median = (values: number[]) => (values.length ? [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]! : NaN);
const deathFights = allFights.filter((f) => f.deathSeconds !== undefined);
const toDeath = deathFights.map((f) => f.deathSeconds!);
console.log(
  `fights: ${allFights.length}, hits on the player per fight: median ${median(allFights.map((f) => f.hits))}, ` +
    `deaths: ${deathFights.length}, hits before a death: median ${median(deathFights.map((f) => f.hits))}, min ${Math.min(...deathFights.map((f) => f.hits))}, ` +
    `first hit to death: min ${Math.min(...toDeath).toFixed(1)} s, median ${median(toDeath).toFixed(1)} s`,
);
