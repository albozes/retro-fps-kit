import { firstOf, modules } from "./module.ts";
import type { BodyAct, ModuleState } from "./module.ts";
import { toWorld } from "./frames.ts";
import { hasDifficulty, nearNode } from "./bot.ts";
import { hasCharacter, hasWeapon } from "./catalog.ts";
import { TICK_RATE, TICK_SECONDS, secondsToTicks } from "./fixedClock.ts";
import { getLevel } from "./level.ts";
import type { Level, LevelEnemy } from "./level.ts";
import type { Vec3 } from "./math.ts";
import { DEFAULT_MODE, getMode, hasMode } from "./modes.ts";
import type { NavGrid } from "./navGrid.ts";
import { createPilot } from "./pilot.ts";
import type { Pilot, Step } from "./pilot.ts";
import type { PlayerInput, PlayerState } from "./player.ts";
import { createSimulation, navGridOf } from "./simulation.ts";
import type { GameEvent, Simulation } from "./simulation.ts";

/**
 * A scene: staged action in the real simulation. Scripted actors send the same inputs as a player, and the guards are
 * the normal AI. The same scene file always gives the same action, tick for tick, so a camera can film it again and again.
 * The game plays a scene in real time (a cutscene), the cinema tool renders it frame by frame (a video).
 * The format: the types below.
 */
export const SCENE_VERSION = 1;

/** Ids of the AI guards of a scene start here, the actors start at 1. */
const FIRST_GUARD_ID = 10_000;
const DEG = Math.PI / 180;

export interface SceneActor {
  /** The name of the actor in this scene. Cameras and scripts use it. */
  readonly id: string;
  /** A character id. Any character can be an actor, also a villain. */
  readonly character: string;
  readonly weapon?: string;
  /** The feet at the start, in meters. */
  readonly at: Vec3;
  /** Degrees. 0 looks along -z, 90 looks along -x. */
  readonly yaw: number;
  /** Hits hurt the actor, but it never dies. */
  readonly neverDies?: boolean;
  /** The part of each hit that hurts the actor, 0 to 1. Default 1. A lower value keeps the red edge of the HUD away. */
  readonly takesDamage?: number;
  /** The actor is a villain of the script: the guards do not fight it, and it fights the heroes. */
  readonly withGuards?: boolean;
  /** The actions, one after the other. Without a script the actor stands still. */
  readonly script?: readonly Step[];
  /** The recorded inputs of a human, in place of a script (`packInputs`). */
  readonly recording?: readonly PackedInput[];
}

export interface SceneGuard {
  readonly id: string;
  readonly character: string;
  readonly at: Vec3;
  /** Degrees. */
  readonly yaw: number;
}

export interface SceneData {
  readonly version: number;
  readonly id: string;
  readonly level: string;
  /** The rules of this mode apply: regeneration, the mission. Without it, the free mode. */
  readonly mode?: string;
  readonly difficulty?: string;
  /** The length of the action. */
  readonly seconds: number;
  /** "all": the guards of the level. A list: guards of the level by name, or extra guards at any place. Without it, none. */
  readonly guards?: "all" | readonly (string | SceneGuard)[];
  /** Another number gives the guards other clothes, reaction times and moves. */
  readonly seed?: number;
  readonly cast: readonly SceneActor[];
}

/** One person in front of the camera. */
export interface ScenePerson {
  readonly name: string;
  readonly guard: boolean;
  readonly state: PlayerState;
}

export interface SceneRun {
  readonly data: SceneData;
  readonly level: Level;
  readonly nav: NavGrid;
  /** The seconds since the start of the action. */
  seconds(): number;
  /** Runs one tick and gives its events. */
  step(): GameEvent[];
  people(): readonly ScenePerson[];
  /** The player id of an actor or a guard. An unknown name throws. */
  idOf(name: string): number;
  /** A number that depends on the complete state. Two runs that differ in anything visible give different numbers. */
  hash(): number;
  /** The state of the rule modules: the train of a ride level, the pets of the actors. */
  extras(): ModuleState;
  /** The move that a body shows now, in place of its normal animation. */
  act(id: number): BodyAct | undefined;
}

/** A recorded input: [ticks, moveRight, moveForward, yaw, pitch, buttons]. Equal inputs in a row are one entry. */
export type PackedInput = readonly [number, number, number, number, number, number];
type PlainInput = Omit<PlayerInput, "sequence" | "viewTick">;
const BUTTONS = ["jump", "fire", "reload", "run", "crouch", "interact"] as const;

export function packInputs(inputs: readonly PlainInput[]): PackedInput[] {
  const packed: [number, number, number, number, number, number][] = [];
  for (const input of inputs) {
    const buttons = BUTTONS.reduce((bits, button, index) => bits | (input[button] ? 1 << index : 0), 0);
    const next = [input.moveRight, input.moveForward, input.yaw, input.pitch, buttons] as const;
    const last = packed.at(-1);
    if (last && next.every((value, index) => value === last[index + 1])) last[0] += 1;
    else packed.push([1, ...next]);
  }
  return packed;
}

export function unpackInputs(packed: readonly PackedInput[]): PlainInput[] {
  return packed.flatMap(([ticks, moveRight, moveForward, yaw, pitch, bits]) => {
    const [jump, fire, reload, run, crouch, interact] = BUTTONS.map((_, index) => (bits & (1 << index)) !== 0) as [boolean, boolean, boolean, boolean, boolean, boolean];
    return Array.from({ length: ticks }, () => ({ moveRight, moveForward, yaw, pitch, jump, fire, reload, run, crouch, interact }));
  });
}

/** Checks the form of a scene file. A bad file throws with the scene id in the message. */
export function checkScene(data: unknown): SceneData {
  const scene = data as SceneData;
  const fail = (problem: string): never => {
    throw new Error(`The scene "${String(scene?.id)}" is bad: ${problem}.`);
  };
  if (typeof scene?.id !== "string" || scene.id === "") fail("it has no id");
  if (scene.version !== SCENE_VERSION) fail(`it has version ${String(scene.version)}, this game reads version ${SCENE_VERSION}`);
  getLevel(scene.level);
  if (scene.mode !== undefined && !hasMode(scene.mode)) fail(`the mode "${scene.mode}" does not exist`);
  if (scene.difficulty !== undefined && !hasDifficulty(scene.difficulty)) fail(`the difficulty "${scene.difficulty}" does not exist`);
  if (!(scene.seconds > 0)) fail("it has no length (seconds)");
  if (!Array.isArray(scene.cast)) fail("it has no cast");
  const extra = Array.isArray(scene.guards) ? scene.guards.filter((guard): guard is SceneGuard => typeof guard !== "string") : [];
  const names = new Set<string>();
  for (const person of [...scene.cast, ...extra]) {
    if (names.has(person.id)) fail(`two people have the name "${person.id}"`);
    names.add(person.id);
    if (!hasCharacter(person.character)) fail(`"${person.id}" has the unknown character "${person.character}"`);
    if (!Array.isArray(person.at) || person.at.length !== 3 || !person.at.every(Number.isFinite)) fail(`"${person.id}" has no place (at)`);
    if (!Number.isFinite(person.yaw)) fail(`"${person.id}" has no yaw`);
  }
  for (const { id, weapon, script, recording } of scene.cast) {
    if (weapon !== undefined && !hasWeapon(weapon)) fail(`"${id}" has the unknown weapon "${weapon}"`);
    if (script && recording) fail(`"${id}" has a script and a recording`);
  }
  for (const module of modules()) module.checkScene?.(scene, getLevel(scene.level), fail);
  return scene;
}

interface Member {
  readonly name: string;
  readonly id: number;
  readonly guard: boolean;
  next?: (self: PlayerState) => PlainInput;
}

export function createSceneRun(data: SceneData): SceneRun {
  const scene = checkScene(data);
  const level = getLevel(scene.level);
  const rules = getMode(scene.mode ?? DEFAULT_MODE);
  const nav = navGridOf(level);
  const simulation: Simulation = createSimulation({ ...level, film: true }, {
    ...(scene.difficulty ? { difficulty: scene.difficulty } : {}),
    endlessAmmo: true,
    ...(rules.regenerate ? { regenerate: rules.regenerate } : {}),
    ...(rules.mission ? { mission: true } : {}),
    ...Object.assign({}, ...modules().map((module) => module.sceneOptions?.(scene))),
  });
  const members: Member[] = [];
  const byName = new Map<string, Member>();
  const add = (member: Member) => {
    members.push(member);
    byName.set(member.name, member);
  };
  const idOf = (name: string): number => {
    const member = byName.get(name);
    if (!member) throw new Error(`The scene "${scene.id}" has no person "${name}". It has: ${[...byName.keys()].join(", ")}.`);
    return member.id;
  };
  const stateOf = (id: number) => simulation.players().find((player) => player.id === id);
  /** True for the side of the guards. */
  const side = (id: number) => id >= FIRST_GUARD_ID || scene.cast[id - 1]?.withGuards === true;
  const pilotWorld = {
    level,
    nav,
    people: () => simulation.players(),
    person: (name: string) => stateOf(idOf(name)),
    foe: (self: number, id: number) => side(self) !== side(id),
  };

  scene.cast.forEach((actor, index) => {
    let at = actor.at;
    let yaw = actor.yaw * DEG;
    const pose = firstOf(modules(), (module) => module.sceneFrame?.(actor, scene, level));
    if (pose) {
      at = toWorld(pose, actor.at);
      yaw += pose.yaw;
    } else {
      // A start place in a wall or over nothing makes the actor fall out of the world.
      const node = nearNode(nav, { x: actor.at[0], y: actor.at[1] + 0.1, z: actor.at[2] });
      const floor = node >= 0 ? nav.position(node) : undefined;
      if (!floor || Math.abs(floor.y - actor.at[1]) > 0.6 || Math.hypot(floor.x - actor.at[0], floor.z - actor.at[2]) > 0.8) {
        throw new Error(`The scene "${scene.id}" starts "${actor.id}" at ${actor.at.join(", ")}, where no floor is.`);
      }
    }
    const id = index + 1;
    simulation.addPlayer(id, actor.weapon, actor.character, {
      at: { position: at, yaw },
      staysDown: true,
      ...(actor.neverDies ? { neverDies: true } : {}),
      ...(actor.takesDamage === undefined ? {} : { takesDamage: actor.takesDamage }),
      ...(actor.withGuards ? { withGuards: true } : {}),
    });
    const inputs = actor.recording && unpackInputs(actor.recording);
    let tick = 0;
    const pilot: Pilot | undefined = inputs ? undefined : createPilot(id, actor.script ?? [], pilotWorld);
    add({
      name: actor.id,
      id,
      guard: false,
      next: (self) => {
        if (pilot) return pilot.next(self);
        tick += 1;
        return inputs![Math.min(tick, inputs!.length) - 1] ?? { moveRight: 0, moveForward: 0, yaw: self.yaw, pitch: self.pitch, jump: false, fire: false, reload: false, run: false, crouch: false };
      },
    });
  });

  // A guard keeps its own id for each seed, so one more guard in the list does not change the others.
  const seed = (scene.seed ?? 0) * 100;
  const posts = (level.enemies ?? []).filter((enemy) => enemy.action === undefined);
  const wanted: (string | SceneGuard)[] = scene.guards === "all" ? posts.map((post) => post.name) : [...(scene.guards ?? [])];
  wanted.forEach((guard, index) => {
    let id = FIRST_GUARD_ID + seed + 50 + index;
    let enemy: LevelEnemy;
    if (typeof guard === "string") {
      const place = posts.findIndex((post) => post.name === guard);
      if (place < 0) throw new Error(`The level "${level.id}" has no guard "${guard}" (scene "${scene.id}").`);
      enemy = posts[place]!;
      id = FIRST_GUARD_ID + seed + place;
    } else {
      enemy = { name: guard.id, position: guard.at, yaw: guard.yaw * DEG, character: guard.character };
    }
    simulation.addBot(id, enemy);
    add({ name: enemy.name, id, guard: true });
  });

  return {
    data: scene,
    level,
    nav,
    seconds: () => simulation.tick() * TICK_SECONDS,
    step() {
      const sequence = simulation.tick() + 1;
      for (const member of members) {
        const self = member.next && stateOf(member.id);
        if (self?.alive) simulation.queueInput(member.id, { ...member.next!(self), sequence, viewTick: sequence - 1 });
      }
      return simulation.step();
    },
    people: () => {
      const states = simulation.players();
      return members.flatMap(({ name, id, guard }) => {
        const state = states.find((player) => player.id === id);
        return state ? [{ name, guard, state }] : [];
      });
    },
    idOf,
    hash() {
      let h = simulation.tick() | 0;
      const mix = (value: number) => {
        h = Math.imul(h ^ Math.round(value * 1e6), 0x85ebca6b);
        h ^= h >>> 13;
      };
      for (const state of simulation.players()) {
        for (const value of [state.id, state.x, state.y, state.z, state.yaw, state.pitch, state.crouch, state.health, state.ammo, state.shotCount]) mix(value);
      }
      const mixAll = (value: unknown): void => {
        if (typeof value === "number") mix(value);
        else if (typeof value === "object" && value !== null) Object.values(value).forEach(mixAll);
      };
      mixAll(simulation.extras());
      return h >>> 0;
    },
    extras: () => simulation.extras(),
    act: (id) => simulation.act(id),
  };
}

/** Runs a scene to its end without a picture: the events with their time, and the state hash of each second. */
export function scoutScene(data: SceneData): { events: { seconds: number; event: GameEvent }[]; hashes: number[]; run: SceneRun } {
  const run = createSceneRun(data);
  const events: { seconds: number; event: GameEvent }[] = [];
  const hashes: number[] = [];
  for (let tick = 1; tick <= secondsToTicks(data.seconds); tick += 1) {
    for (const event of run.step()) events.push({ seconds: run.seconds(), event });
    if (tick % TICK_RATE === 0) hashes.push(run.hash());
  }
  return { events, hashes, run };
}
