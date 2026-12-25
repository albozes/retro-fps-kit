import {
  AnimationMixer,
  BufferGeometry,
  Color,
  DataTexture,
  Float32BufferAttribute,
  Group,
  LoopRepeat,
  Points,
  PointsMaterial,
  Quaternion,
  RepeatWrapping,
  Vector3,
} from "three";
import type { AnimationAction, MeshBasicMaterial, Object3D, Texture } from "three";
import { clone } from "three/addons/utils/SkeletonUtils.js";
import characterData from "@game/data/characters.json" with { type: "json" };
import weaponData from "@game/data/weapons.json" with { type: "json" };
import animation from "../data/animation.json" with { type: "json" };
import tuning from "@game/data/view/levelEffects.json" with { type: "json" };
import water from "@game/data/view/water.json" with { type: "json" };
import { Fires } from "./fire.ts";
import { random, spotTexture } from "./fxShared.ts";
import type { Model } from "./models.ts";
import { Motes } from "./motes.ts";
import { rig } from "./rig.ts";

export { random };

/** An error in the level data. Its message is for the player and names the object. */
export class LevelError extends Error {}

/** Bright short dashes on black (green channel, for an alpha map). They repeat at the top and bottom edges. */
export function dashPattern(width: number, height: number, dashes: number, length: readonly [number, number], seed: number): Uint8Array {
  const next = random(seed);
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < dashes; i += 1) {
    const x = Math.floor(next() * width);
    const start = next() * height;
    const size = (length[0] + next() * (length[1] - length[0])) * height;
    for (let step = 0; step < size; step += 1) {
      const y = Math.floor(start + step) % height;
      // Bright at the head of the dash, dim at its tail.
      const value = Math.round(255 * (step / size));
      const index = (y * width + x) * 4;
      data[index + 1] = Math.max(data[index + 1]!, value);
      data[index + 3] = 255;
    }
  }
  return data;
}

let flowPattern: DataTexture | undefined;

/** Makes an effect material run like water: a dash pattern moves over it as its alpha map. */
export function makeFlowing(material: MeshBasicMaterial, speed: number): Texture {
  if (!flowPattern) {
    const [width, height] = tuning.flow.size as [number, number];
    flowPattern = new DataTexture(
      dashPattern(width, height, tuning.flow.dashes, tuning.flow.dashLength as [number, number], tuning.flow.seed),
      width,
      height,
    );
    flowPattern.wrapS = flowPattern.wrapT = RepeatWrapping;
    flowPattern.needsUpdate = true;
  }
  const texture = flowPattern.clone();
  texture.repeat.set(...(tuning.flow.repeat as [number, number]));
  texture.userData.flow = speed;
  material.alphaMap = texture;
  material.needsUpdate = true;
  return texture;
}

/** The number of times the clip passed the hit time between two clip times. The clip loops. */
export function hitsBetween(before: number, after: number, length: number, hit: number): number {
  if (length <= 0 || after < before) return 0;
  const loops = (time: number) => Math.floor((time - hit) / length);
  return loops(after) - loops(before);
}

interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
}

/** The settings of a particle cloud: the hammer dust, or the mist at the foot of a water fall. */
export interface CloudSettings {
  readonly perHit: number;
  readonly max: number;
  readonly lifeSeconds: readonly number[];
  readonly spread: number;
  readonly outSpeed: number;
  /** Meters per second squared, down. A negative value lets the grains rise. */
  readonly gravity: number;
  readonly drag: number;
  readonly size: number;
  readonly color: string;
  readonly opacity: number;
}

/** The mist settings: one grain per burst, and `perSecond` bursts along the foot of a fall. */
const MIST: CloudSettings = { ...water.mist, perHit: 1 };

/** Dust grains that fall and fade. No rendering, so the tests run it. */
export class DustCloud {
  readonly particles: Particle[] = [];
  private readonly next: () => number;
  private readonly settings: CloudSettings;

  constructor(seed = 1, settings: CloudSettings = tuning.dust) {
    this.next = random(seed);
    this.settings = settings;
  }

  burst(at: Vector3): void {
    const { perHit, max, lifeSeconds, spread, outSpeed } = this.settings;
    for (let i = 0; i < perHit; i += 1) {
      if (this.particles.length >= max) this.particles.shift();
      const angle = this.next() * Math.PI * 2;
      const speed = outSpeed * (0.3 + 0.7 * this.next());
      this.particles.push({
        x: at.x + (this.next() - 0.5) * spread,
        y: at.y + (this.next() - 0.5) * spread,
        z: at.z + (this.next() - 0.5) * spread,
        vx: Math.cos(angle) * speed,
        vy: (this.next() - 0.3) * speed,
        vz: Math.sin(angle) * speed,
        age: 0,
        life: lifeSeconds[0]! + this.next() * (lifeSeconds[1]! - lifeSeconds[0]!),
      });
    }
  }

  step(seconds: number): void {
    const { gravity, drag } = this.settings;
    const keep = Math.exp(-drag * seconds);
    for (const p of this.particles) {
      p.vx *= keep;
      p.vz *= keep;
      p.vy = p.vy * keep - gravity * seconds;
      p.x += p.vx * seconds;
      p.y += p.vy * seconds;
      p.z += p.vz * seconds;
      p.age += seconds;
    }
    for (let i = this.particles.length - 1; i >= 0; i -= 1) {
      if (this.particles[i]!.age >= this.particles[i]!.life) this.particles.splice(i, 1);
    }
  }
}

/** Draws a dust cloud as points. */
class DustView {
  readonly cloud: DustCloud;
  readonly points: Points;
  private readonly geometry = new BufferGeometry();
  private readonly color: Color;

  constructor(settings: CloudSettings = tuning.dust) {
    this.cloud = new DustCloud(1, settings);
    this.color = new Color(settings.color);
    const material = new PointsMaterial({
      size: settings.size,
      map: spotTexture(),
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      opacity: settings.opacity,
    });
    this.points = new Points(this.geometry, material);
    this.points.frustumCulled = false;
  }

  update(seconds: number): void {
    this.cloud.step(seconds);
    const positions: number[] = [];
    const colors: number[] = [];
    for (const p of this.cloud.particles) {
      positions.push(p.x, p.y, p.z);
      // Fade in fast, fade out slowly.
      const fade = Math.min(1, p.age * 8, (p.life - p.age) / (p.life * 0.6));
      colors.push(this.color.r, this.color.g, this.color.b, fade);
    }
    this.geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
    this.geometry.setAttribute("color", new Float32BufferAttribute(colors, 4));
  }
}

/** A level actor: the `SPAWN_ENEMY_` empty, read before the game removes it. */
export interface ActorPlace {
  readonly name: string;
  readonly character: string;
  readonly action: string;
  readonly position: Vector3;
  readonly rotation: Quaternion;
}

/** Reads a level actor from an empty with the property `action`. Other objects give `undefined`. */
export function actorPlace(object: Object3D): ActorPlace | undefined {
  if (!object.name.startsWith("SPAWN_ENEMY_") || object.userData.action === undefined) return undefined;
  const { action, character } = object.userData as Record<string, unknown>;
  if (typeof action !== "string" || !(action in tuning.actors)) {
    throw new LevelError(`The level actor "${object.name}" has the action "${String(action)}". Add it to levelEffects.json.`);
  }
  if (typeof character !== "string") throw new LevelError(`The level actor "${object.name}" needs a "character".`);
  return {
    name: object.name,
    character,
    action,
    position: object.getWorldPosition(new Vector3()),
    rotation: object.getWorldQuaternion(new Quaternion()),
  };
}

interface Actor {
  action: AnimationAction;
  readonly mixer: AnimationMixer;
  readonly hit: Vector3 | undefined;
  readonly hitSeconds: number;
  readonly body: Object3D;
  readonly model: Model;
  readonly prop: Object3D | undefined;
  readonly settings: ActorSettings;
  /** The weapon of the character on the `weapon` socket, for a role with `draw`. Hidden until the reaction. */
  drawn?: Object3D;
  drawError?: unknown;
  /** The reaction to the photo, after `catchActors`. */
  caught?: Caught;
}

interface CaughtRole {
  readonly clip: string;
  readonly drop?: boolean;
  /** Seconds after the flash when the held model falls. */
  readonly dropSeconds?: number;
  /** The weapon of the character comes onto the `weapon` socket. The clip moves the socket (holster, hand, air). */
  readonly draw?: boolean;
  readonly chargeMetersPerSecond?: number;
  readonly stopMeters?: number;
  /** Seconds after the flash when a charging actor reaches stopMeters. He runs at chargeMetersPerSecond, so he starts
   * late when the player is near, and holds the first pose of the loop (the raised hammer) until then. */
  readonly arriveSeconds?: number;
  /** [from, to] seconds after the flash: the actor stumbles toward the player at walkClipSpeed (animation.json). */
  readonly stumble?: readonly number[];
  /** The clip waits this long after the flash, on its first frame. */
  readonly startSeconds?: number;
  readonly leap?: Leap;
}

/** A run on a curve that ends with a hop into a box (levelEffects.json, `inspect`). `via` and `end`: world x and z. */
export interface Leap {
  readonly from: number;
  readonly to: number;
  readonly via: readonly number[];
  readonly end: readonly number[];
  readonly hopFrom: number;
  readonly hopMeters: number;
  readonly sinkMeters: number;
  readonly hideSeconds: number;
}

/** The place of a leaping actor, `seconds` after the flash. `yaw`: the direction of the run. */
export function leapPlace(start: Vector3, leap: Leap, seconds: number): { position: Vector3; yaw: number; hidden: boolean } {
  const t = Math.min(1, Math.max(0, (seconds - leap.from) / (leap.to - leap.from)));
  const curve = (a: number, b: number, c: number) => (1 - t) ** 2 * a + 2 * t * (1 - t) * b + t * t * c;
  const slope = (a: number, b: number, c: number) => (1 - t) * (b - a) + t * (c - b);
  const [vx, vz] = leap.via as [number, number];
  const [ex, ez] = leap.end as [number, number];
  const hop = Math.max(0, (t - leap.hopFrom) / (1 - leap.hopFrom));
  const y = start.y + leap.hopMeters * 4 * hop * (1 - hop) - leap.sinkMeters * hop ** 3;
  return {
    position: new Vector3(curve(start.x, vx, ex), y, curve(start.z, vz, ez)),
    yaw: Math.atan2(-slope(start.x, vx, ex), -slope(start.z, vz, ez)),
    hidden: seconds >= leap.hideSeconds,
  };
}

/** The clip of one actor (levelEffects.json, `clips`). */
export interface ActorClip {
  readonly clip: string;
  /** Degrees about the handle of the held model. */
  readonly heldTurn?: number;
  /** Models at a place in the space of the actor. */
  readonly beside?: readonly { readonly model: string; readonly at: readonly number[] }[];
}

interface ActorSettings {
  readonly hitSeconds: number;
  /** The actors with this action take these clips in turn. Undefined: the clip with the name of the action. */
  readonly clips?: readonly ActorClip[];
  /** Dust falls at this place of the actor with each hit. */
  readonly dust?: boolean;
  readonly hitPoint?: readonly number[];
  readonly held?: string;
  readonly gripAt?: number;
  readonly heldDepth?: number;
  /** The place on the held model that pipe smoke rises from (`pipeSmoke`). */
  readonly smokeAt?: readonly number[];
  readonly caught?: { readonly turnSeconds: number; readonly fadeSeconds: number; readonly roles: readonly CaughtRole[] };
}

interface Caught {
  readonly role: CaughtRole;
  readonly target: Vector3;
  readonly start: Vector3;
  readonly fromYaw: number;
  readonly toYaw: number;
  seconds: number;
  /** The fall speed of a dropped held model. */
  fall: number;
  /** The run speed of a charging actor (m/s), and the time after the flash when he starts to run. */
  speed?: number;
  runFrom?: number;
  /** The clip time when a charging actor stopped at `stopMeters`: the clip holds this pose. */
  stoppedAt?: number;
}

/**
 * The clip time of a reaction role, `seconds` after the flash. A clip without loop stops on its last frame.
 * A looping clip with `loopFrom` plays its start part once and then loops from `loopFrom`, at `rate`.
 */
export function roleClipTime(seconds: number, duration: number, clip: { readonly loop: boolean; readonly loopFrom?: number }, rate = 1): number {
  if (!clip.loop) return Math.min(seconds, duration);
  const start = clip.loopFrom ?? 0;
  if (seconds < start) return seconds;
  const cycle = duration - start;
  return cycle > 0 ? start + (((seconds - start) * rate) % cycle) : start;
}

/** The model file of the weapon of a character (characters.json and weapons.json of the sim). */
export function characterWeaponModel(character: string): string {
  const characters = characterData as Record<string, { weapon?: string; extends?: string }>;
  let entry = characters[character];
  while (entry && !entry.weapon && entry.extends) entry = characters[entry.extends];
  const weapon = entry?.weapon;
  const model = weapon ? (weaponData.weapons as Record<string, { model?: string }>)[weapon]?.model : undefined;
  if (!model) throw new LevelError(`The character "${character}" has no weapon model for the reaction to the photo.`);
  return model;
}

const SOCKET_OFFSET = animation.gun.socketOffset as [number, number, number];

const UP = new Vector3(0, 1, 0);

/** The yaw of a body at `from` that faces `to`. A character faces -z, as a player with yaw 0. */
function faceYaw(from: Vector3, to: Vector3): number {
  return Math.atan2(-(to.x - from.x), -(to.z - from.z));
}

const NO_SETTINGS = {} as ActorSettings;

/** The model that the actors of an action hold (a name for `loadModel`), or undefined. */
export function actorHeld(action: string): string | undefined {
  const settings = (tuning.actors as Record<string, unknown>)[action] as { held?: string } | undefined;
  return settings?.held;
}

/** A move of the held model along its handle (model -y, meters): `gripAt`. 0 when the action has no `gripAt`. */
export function heldGrip(action: string): number {
  const settings = (tuning.actors as Record<string, unknown>)[action] as { gripAt?: number } | undefined;
  const grip = settings?.gripAt ?? 0;
  if (!Number.isFinite(grip)) throw new LevelError(`The actor action "${action}" needs a number "gripAt".`);
  return grip;
}

/** The place of the held model in the space of the `fist` bone: meters, and degrees about the handle. */
export function heldPlace(action: string, clip: ActorClip): { readonly x: number; readonly y: number; readonly turn: number } {
  const settings = (tuning.actors as Record<string, unknown>)[action] as ActorSettings | undefined;
  return { x: settings?.heldDepth ?? 0, y: -heldGrip(action), turn: clip.heldTurn ?? 0 };
}

/** The clips that the actors of an action take in turn. */
export function actorClips(action: string): readonly ActorClip[] {
  const settings = (tuning.actors as Record<string, unknown>)[action] as ActorSettings | undefined;
  return settings?.clips ?? [{ clip: action }];
}

/** What the level effects need from the game view each frame. */
export interface LevelViewState {
  /** The camera position in world space. The air motes follow it. */
  readonly camera: Vector3;
  /** The particle limit of the quality tier (`quality.json`). */
  readonly maxParticles: number;
}

/** A thing that hangs from its origin, for example a lamp on a cord with its light. */
interface Swing {
  readonly object: Object3D;
  /** The widest angle in radians, and the seconds of one swing. */
  readonly angle: number;
  readonly period: number;
}

/** The turn of a hanging thing about x and z. Two slow waves change the size of the swing, so it does not look like a clock. */
export function swingTurn(time: number, angle: number, period: number): [number, number] {
  const phase = (time / period) * Math.PI * 2;
  const size = 0.75 + 0.25 * Math.sin(phase * 0.083);
  return [angle * size * Math.sin(phase), angle * 0.35 * Math.sin(phase * 1.07 + 1)];
}

/** The moving parts of a level: flowing water, actors, dust, fire, flickering lights and motes. */
export class LevelEffects {
  readonly group = new Group();
  readonly fires = new Fires(this.group);
  readonly motes = new Motes(this.group);
  private readonly flows: Texture[] = [];
  private readonly swings: Swing[] = [];
  private swingTime = 0;
  /** The feet of the water falls (two ends of a line each) and the mist that rises there. */
  private readonly falls: [Vector3, Vector3][] = [];
  private mist: DustView | undefined;
  private mistDue = 0;
  private readonly mistRandom = random(5);
  private readonly actors: Actor[] = [];
  private dust: DustView | undefined;
  /** The held pipes that smoke rises from, and the smoke. */
  private readonly pipes: { readonly pipe: Object3D; readonly at: Vector3 }[] = [];
  private smoke: DustView | undefined;
  private smokeDue = 0;
  private readonly pending: Promise<unknown>[] = [];

  /** `loader` loads a model by name (the weapons for a role with `draw`). Tests give their own. */
  private readonly loader: (name: string) => Promise<Model>;

  constructor(loader: (name: string) => Promise<Model> = (name) => import("./models.ts").then((m) => m.loadModel(name))) {
    this.loader = loader;
  }

  /** Resolves when the weapons of the actors and the models beside them are loaded. Fails when a model beside an actor does not load. */
  get loading(): Promise<unknown> {
    return Promise.all(this.pending);
  }

  /** Reads the properties `swing` (degrees) and `period` (seconds) of a `SWING_` empty. */
  addSwing(object: Object3D): void {
    const { swing, period } = object.userData as Record<string, unknown>;
    if (typeof swing !== "number" || typeof period !== "number" || !(period > 0)) {
      throw new LevelError(`The hanging object "${object.name}" needs the numbers "swing" (degrees) and "period" (seconds).`);
    }
    this.swings.push({ object, angle: (swing * Math.PI) / 180, period });
  }

  addFlow(texture: Texture): void {
    this.flows.push(texture);
  }

  /** Shows an actor. It throws when the model has no clip for the action. */
  addActor(place: ActorPlace, model: Model, held?: Model): void {
    // An action without an entry in levelEffects.json is only a clip.
    const settings = (tuning.actors as unknown as Readonly<Record<string, ActorSettings>>)[place.action] ?? NO_SETTINGS;
    const clips = actorClips(place.action);
    const own = clips[this.actors.filter((other) => other.settings === settings).length % clips.length]!;
    const clipName = own.clip;
    const clip = model.animations.find((candidate) => candidate.name === clipName);
    if (!clip) {
      throw new LevelError(`The character "${place.character}" has no clip "${clipName}" for the level actor "${place.name}".`);
    }
    const body = clone(model.scene);
    body.position.copy(place.position);
    body.quaternion.copy(place.rotation);
    let prop: Object3D | undefined;
    if (held) {
      // The `fist` bone is the hole of the closed right fist (rig_generated.add_fist_socket):
      // +y along the hole toward the thumb, +z the punch direction. A held model uses the same axes.
      const socket = body.getObjectByName("fist");
      if (!socket) {
        throw new LevelError(`The character "${place.character}" has no fist socket for the held model of "${place.name}".`);
      }
      prop = held.scene.clone();
      const { x, y, turn } = heldPlace(place.action, own);
      prop.position.set(x, y, 0);
      prop.rotation.y = (turn * Math.PI) / 180;
      socket.add(prop);
    }
    this.group.add(body);
    const mixer = new AnimationMixer(body);
    const action = mixer.clipAction(clip);
    action.setLoop(LoopRepeat, Infinity);
    action.play();
    // Each actor starts at another part of the swing, so they do not move in step.
    action.time = (this.actors.length * tuning.actors.phaseStep * clip.duration) % clip.duration;
    for (const { model: name, at } of own.beside ?? []) {
      this.pending.push(
        this.loader(name).then((beside) => {
          const object = beside.scene.clone();
          object.position.set(...(at as [number, number, number])).applyQuaternion(place.rotation).add(place.position);
          object.quaternion.copy(place.rotation);
          this.group.add(object);
        }),
      );
    }
    if (settings.smokeAt) {
      if (!prop) throw new LevelError(`The level actor "${place.name}" needs a held model for its smoke.`);
      this.pipes.push({ pipe: prop, at: new Vector3(...(settings.smokeAt as [number, number, number])) });
      if (!this.smoke) {
        this.smoke = new DustView(tuning.pipeSmoke);
        this.group.add(this.smoke.points);
      }
    }
    const hit = settings.dust
      ? new Vector3(...(settings.hitPoint as [number, number, number])).applyQuaternion(place.rotation).add(place.position)
      : undefined;
    if (hit && !this.dust) {
      this.dust = new DustView();
      this.group.add(this.dust.points);
    }
    const actor: Actor = { action, mixer, hit, hitSeconds: settings.hitSeconds, body, model, prop, settings };
    this.actors.push(actor);
    // Only the actor that gets a role with `draw` gets the weapon. catchActors gives the roles in this order.
    const caughtBefore = this.actors.filter((other) => other.settings.caught).length - 1;
    const roles = settings.caught?.roles as readonly CaughtRole[] | undefined;
    if (roles?.[caughtBefore % roles.length]?.draw) {
      const socket = body.getObjectByName("weapon");
      if (!socket) throw new LevelError(`The character "${place.character}" has no weapon socket for the reaction of "${place.name}".`);
      const name = characterWeaponModel(place.character);
      this.pending.push(
        this.loader(name).then(
          (weapon) => {
            // As characterView: the weapon model (y up, -z forward) turns onto the socket (y forward, z up).
            const drawn = weapon.scene.clone();
            drawn.rotation.x = Math.PI / 2;
            drawn.position.set(...SOCKET_OFFSET);
            drawn.visible = false;
            socket.add(drawn);
            actor.drawn = drawn;
          },
          (error: unknown) => {
            actor.drawError = error;
          },
        ),
      );
    }
  }

  /**
   * The mission photo: each actor with a `caught` setting turns to the target (the player's feet) and plays its role.
   * It throws when a model has no clip for a role.
   */
  catchActors(target: Vector3): void {
    let index = 0;
    for (const actor of this.actors) {
      const caught = actor.settings.caught;
      if (!caught || actor.caught) continue;
      const role = caught.roles[index % caught.roles.length]!;
      index += 1;
      const clip = actor.model.animations.find((candidate) => candidate.name === role.clip);
      if (!clip) throw new LevelError(`An actor model has no clip "${role.clip}" for its reaction to the photo.`);
      const face = new Vector3(0, 0, -1).applyQuaternion(actor.body.quaternion);
      actor.caught = { role, target: target.clone(), start: actor.body.position.clone(), fromYaw: Math.atan2(-face.x, -face.z), toYaw: faceYaw(actor.body.position, target), seconds: 0, fall: 0 };
      if (role.chargeMetersPerSecond !== undefined) {
        const way = Math.max(0, Math.hypot(target.x - actor.body.position.x, target.z - actor.body.position.z) - (role.stopMeters ?? 0));
        const from = rig.clips.find((candidate) => candidate.name === role.clip)?.loopFrom ?? 0;
        const earliest = Math.max(from, caught.turnSeconds);
        actor.caught.speed = role.chargeMetersPerSecond;
        actor.caught.runFrom = role.arriveSeconds === undefined ? earliest : Math.max(earliest, role.arriveSeconds - way / role.chargeMetersPerSecond);
      }
      if (role.draw && !actor.drawn) {
        throw new LevelError(`The weapon of an actor did not load for its reaction to the photo: ${String(actor.drawError ?? "still loading")}`);
      }
      const next = actor.mixer.clipAction(clip);
      next.setLoop(LoopRepeat, Infinity);
      next.reset().play();
      // react() sets the clip time: a start part, a loop part and the run speed (roleClipTime).
      next.timeScale = 0;
      next.crossFadeFrom(actor.action, caught.fadeSeconds, false);
      actor.action = next;
      if (role.drop && actor.prop && !role.dropSeconds) this.group.attach(actor.prop);
    }
  }

  /** The number of actors that react to the photo (tests). */
  get caughtCount(): number {
    return this.actors.filter((actor) => actor.caught).length;
  }

  private react(actor: Actor, caught: Caught, seconds: number): void {
    const turn = actor.settings.caught!.turnSeconds;
    caught.seconds += seconds;
    const part = Math.min(1, caught.seconds / turn);
    const change = Math.atan2(Math.sin(caught.toYaw - caught.fromYaw), Math.cos(caught.toYaw - caught.fromYaw));
    actor.body.quaternion.setFromAxisAngle(UP, caught.fromYaw + change * part);
    const { role } = caught;
    const info: { readonly loop: boolean; readonly loopFrom?: number } = rig.clips.find((clip) => clip.name === role.clip) ?? { loop: true };
    const charging = role.chargeMetersPerSecond !== undefined && part === 1 && caught.seconds >= (caught.runFrom ?? info.loopFrom ?? 0);
    // The legs of a charge clip come from `run`: at this rate the feet do not slide.
    const rate = caught.speed !== undefined ? caught.speed / animation.runClipSpeed : 1;
    let clipSeconds = Math.max(0, caught.seconds - (role.startSeconds ?? 0));
    const from = info.loopFrom ?? 0;
    if (caught.runFrom !== undefined && clipSeconds > from) clipSeconds = Math.max(from, clipSeconds - (caught.runFrom - from));
    const time = caught.stoppedAt ?? roleClipTime(clipSeconds, actor.action.getClip().duration, info, rate);
    actor.action.time = time;
    if (role.leap && caught.seconds >= role.leap.from) {
      const place = leapPlace(caught.start, role.leap, caught.seconds);
      actor.body.position.copy(place.position);
      actor.body.quaternion.setFromAxisAngle(UP, place.yaw);
      actor.body.visible = !place.hidden;
    }
    if (actor.drawn) actor.drawn.visible = caught.seconds >= actor.settings.caught!.fadeSeconds;
    if (role.drop && actor.prop && actor.prop.parent !== this.group && caught.seconds >= (role.dropSeconds ?? 0)) this.group.attach(actor.prop);
    if (role.drop && actor.prop && actor.prop.parent === this.group) {
      // The dropped model falls to the floor of the actor and tips over.
      const floor = actor.body.position.y + 0.05;
      caught.fall += 9.8 * seconds;
      actor.prop.position.y = Math.max(floor, actor.prop.position.y - caught.fall * seconds);
      actor.prop.rotation.x = Math.min(Math.PI / 2, actor.prop.rotation.x + 4 * seconds);
    }
    if (role.stumble && caught.seconds > role.stumble[0]! && caught.seconds - seconds < role.stumble[1]!) {
      // The clip walks on the spot in this time: the body moves at the ground speed of the walk.
      const active = Math.min(caught.seconds, role.stumble[1]!) - Math.max(caught.seconds - seconds, role.stumble[0]!);
      const to = new Vector3(caught.target.x - actor.body.position.x, 0, caught.target.z - actor.body.position.z);
      if (to.length() > 1) actor.body.position.addScaledVector(to.normalize(), animation.walkClipSpeed * active);
    }
    if (charging && caught.speed !== undefined && caught.stoppedAt === undefined) {
      const to = new Vector3(caught.target.x - actor.body.position.x, 0, caught.target.z - actor.body.position.z);
      const step = Math.min(caught.speed * seconds, Math.max(0, to.length() - (role.stopMeters ?? 0)));
      if (step > 0) actor.body.position.addScaledVector(to.normalize(), step);
      else caught.stoppedAt = time;
    }
  }

  /** Lets mist rise along the foot of a water fall: the line from one end to the other. */
  addFall(foot: [Vector3, Vector3]): void {
    this.falls.push(foot);
    if (!this.mist) {
      this.mist = new DustView(MIST);
      this.group.add(this.mist.points);
    }
  }

  /** The middle of the foot of each water fall: the place of its sound. */
  get fallPlaces(): Vector3[] {
    return this.falls.map(([from, to]) => from.clone().lerp(to, 0.5));
  }

  get fallCount(): number {
    return this.falls.length;
  }

  /** The mist grains in the air now. */
  get mistCount(): number {
    return this.mist?.cloud.particles.length ?? 0;
  }

  /** The number of smoke grains over the pipes (tests). */
  get smokeCount(): number {
    return this.smoke?.cloud.particles.length ?? 0;
  }

  get actorCount(): number {
    return this.actors.length;
  }

  update(seconds: number, view?: LevelViewState): void {
    this.swingTime += seconds;
    for (const { object, angle, period } of this.swings) [object.rotation.x, object.rotation.z] = swingTurn(this.swingTime, angle, period);
    for (const texture of this.flows) {
      texture.offset.y = (texture.offset.y + (texture.userData.flow as number) * seconds) % 1;
    }
    for (const actor of this.actors) {
      if (actor.caught) {
        this.react(actor, actor.caught, seconds);
        actor.mixer.update(seconds);
        continue;
      }
      const before = actor.action.time;
      actor.mixer.update(seconds);
      const length = actor.action.getClip().duration;
      // The action time wraps at the loop end. Count the hits on the unwrapped time.
      const after = actor.action.time < before ? actor.action.time + length : actor.action.time;
      const hits = hitsBetween(before, after, length, actor.hitSeconds);
      if (actor.hit && this.dust) for (let i = 0; i < hits; i += 1) this.dust.cloud.burst(actor.hit);
    }
    this.dust?.update(seconds);
    if (this.smoke) {
      this.smokeDue += tuning.pipeSmoke.perSecond * this.pipes.length * seconds;
      const at = new Vector3();
      for (; this.smokeDue >= 1; this.smokeDue -= 1) {
        const { pipe, at: bowl } = this.pipes[Math.floor(this.mistRandom() * this.pipes.length)]!;
        pipe.updateWorldMatrix(true, false);
        pipe.localToWorld(at.copy(bowl));
        at.y += tuning.pipeSmoke.above;
        this.smoke.cloud.burst(at);
      }
      this.smoke.update(seconds);
    }
    if (this.mist) {
      this.mistDue += water.mist.perSecond * this.falls.length * seconds;
      const at = new Vector3();
      for (; this.mistDue >= 1; this.mistDue -= 1) {
        const [from, to] = this.falls[Math.floor(this.mistRandom() * this.falls.length)]!;
        this.mist.cloud.burst(at.lerpVectors(from, to, this.mistRandom()));
      }
      this.mist.update(seconds);
    }
    this.fires.update(seconds, view?.maxParticles);
    this.motes.update(seconds, view?.camera, view?.maxParticles);
  }
}
