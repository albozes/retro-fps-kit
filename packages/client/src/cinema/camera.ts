import { Euler, MathUtils, Matrix4, Quaternion, Vector3 } from "three";
import { eyePosition, hash01, raycastLevel, toWorld } from "@kit/sim";
import type { Level, PlayerState, Pose, Vec3 } from "@kit/sim";

/**
 * The cameras of a shot. A camera reads the people of the scene and never changes them.
 * All times `t` go from 0 (first frame of the shot) to 1 (last frame).
 */

/** A point in the world, a person by name, a place beside a person, or a place on a wagon of the train. */
export type Anchor =
  | Vec3
  | string
  /** A point in the frame of a wagon (x right, y up, z to the back), so the camera rides with the train. */
  | { readonly wagon: number; readonly at: Vec3 }
  | {
      readonly of: string;
      /** Meters above the feet. Without it, the chest. */
      readonly up?: number;
      /** Meters to the right and ahead of the person, in its own view direction. */
      readonly right?: number;
      readonly ahead?: number;
      /** The person at the start of the shot. The camera then does not go with it. */
      readonly still?: boolean;
    };

export interface PathKey {
  readonly t: number;
  readonly eye: Anchor;
  readonly look: Anchor;
  /** Vertical field of view in degrees. Without it, the lens of the game. */
  readonly fov?: number;
  /** Degrees. */
  readonly roll?: number;
}

export type ShotCamera =
  /** The eyes of a person, with its weapon in the hands. A guard is possible too. */
  | { readonly type: "eyes"; readonly of: string; readonly fov?: number }
  /** A camera on a rail: one key is a still camera, two keys are a dolly or a crane, more keys are a curve. */
  | { readonly type: "path"; readonly keys: readonly PathKey[]; readonly ease?: "linear" | "smooth" | "in" | "out" }
  | {
      readonly type: "orbit";
      readonly around: Anchor;
      /** Meters. Two values: from the start to the end of the shot. */
      readonly radius: number | readonly [number, number];
      readonly height: number | readonly [number, number];
      /** Degrees around the point. 0 stands on the +z side, 90 on the +x side. */
      readonly from: number;
      readonly to: number;
      readonly fov?: number;
    }
  /** Behind or before a person. It goes with the person with a soft delay. */
  | {
      readonly type: "follow";
      readonly of: string;
      readonly right?: number;
      readonly up?: number;
      /** A negative value stands before the person and looks back at it. */
      readonly back?: number;
      /** Seconds of the soft delay. */
      readonly lag?: number;
      readonly fov?: number;
    };

/** The small moves of a camera in the hand. `shots` adds a hit for each gunshot near the camera. */
export interface Shake {
  readonly hand?: number;
  readonly shots?: number;
}

export interface CameraPose {
  readonly eye: Vector3;
  readonly turn: Quaternion;
  readonly fov: number;
}

export interface CameraWorld {
  readonly level: Level;
  readonly lens: number;
  person(name: string): PlayerState;
  /** The pose of a wagon of the level ride in this frame. */
  wagon?(index: number): Pose;
}

const CHEST = 1.25;
const WALL_GAP = 0.25;
const UP = new Vector3(0, 1, 0);

const pair = (value: number | readonly [number, number], t: number) => (typeof value === "number" ? value : value[0] + (value[1] - value[0]) * t);

export function ease(kind: "linear" | "smooth" | "in" | "out", t: number): number {
  if (kind === "linear") return t;
  if (kind === "in") return t * t;
  if (kind === "out") return 1 - (1 - t) ** 2;
  return t * t * (3 - 2 * t);
}

function catmull(a: number, b: number, c: number, d: number, t: number): number {
  return 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
}

/** Smooth noise from -1 to 1. The same time always gives the same value. */
function noise(seconds: number, channel: number): number {
  const cell = Math.floor(seconds);
  const part = ease("smooth", seconds - cell);
  const at = (n: number) => hash01(n, 900 + channel) * 2 - 1;
  return at(cell) + (at(cell + 1) - at(cell)) * part;
}

export class CameraRig {
  private readonly camera: ShotCamera;
  private readonly world: CameraWorld;
  private readonly shake: Shake;
  private readonly stills = new Map<string, Vector3>();
  private followEye: Vector3 | undefined;
  private followLook: Vector3 | undefined;
  private kick = 0;
  private time = 0;

  constructor(camera: ShotCamera, world: CameraWorld, shake: Shake = {}) {
    this.camera = camera;
    this.world = world;
    this.shake = shake;
    if (camera.type === "path" && (camera.keys.length === 0 || camera.keys.some((key, i) => i > 0 && key.t <= camera.keys[i - 1]!.t))) {
      throw new Error("A path camera needs at least one key, and the times (t) of its keys must go up.");
    }
  }

  /** A gunshot near the camera. */
  bump(strength: number): void {
    this.kick = Math.min(1, this.kick + strength);
  }

  private anchor(anchor: Anchor, key: string): Vector3 {
    if (typeof anchor === "string") return this.anchor({ of: anchor }, key);
    if ("wagon" in anchor) {
      if (!this.world.wagon) throw new Error("A camera key is on a wagon, but the scene has no train.");
      return new Vector3(...toWorld(this.world.wagon(anchor.wagon), anchor.at));
    }
    if ("of" in anchor) {
      const held = this.stills.get(key);
      if (held) return held.clone();
      const { x, y, z, yaw, crouch } = this.world.person(anchor.of);
      const [right, ahead] = [anchor.right ?? 0, anchor.ahead ?? 0];
      const point = new Vector3(
        x + Math.cos(yaw) * right - Math.sin(yaw) * ahead,
        y + (anchor.up ?? CHEST - 0.45 * crouch),
        z - Math.sin(yaw) * right - Math.cos(yaw) * ahead,
      );
      if (anchor.still) this.stills.set(key, point.clone());
      return point;
    }
    return new Vector3(...anchor);
  }

  /** Pulls a camera out of a wall: it stays on the line from its subject. */
  private free(subject: Vector3, eye: Vector3): Vector3 {
    const line = eye.clone().sub(subject);
    const distance = line.length();
    if (distance < 0.01) return eye;
    line.divideScalar(distance);
    const wall = raycastLevel(this.world.level, subject.toArray(), line.toArray(), distance + WALL_GAP);
    return wall === undefined ? eye : subject.clone().addScaledVector(line, Math.max(0.1, wall - WALL_GAP));
  }

  /** `t`: the place in the shot, 0 to 1. `seconds`: the time since the last frame (not slowed). */
  pose(t: number, seconds: number): CameraPose {
    const { camera, world } = this;
    this.time += seconds;
    this.kick *= 0.5 ** (seconds / 0.07);
    let fov = ("fov" in camera ? camera.fov : undefined) ?? world.lens;
    let roll = 0;
    let eye: Vector3;
    let turn: Quaternion;
    if (camera.type === "eyes") {
      const person = world.person(camera.of);
      eye = new Vector3(...eyePosition(person));
      turn = new Quaternion().setFromEuler(new Euler(person.pitch, person.yaw, 0, "YXZ"));
    } else {
      let look: Vector3;
      if (camera.type === "path") {
        const { keys } = camera;
        const eyes = keys.map((key, i) => this.anchor(key.eye, `eye${i}`));
        const looks = keys.map((key, i) => this.anchor(key.look, `look${i}`));
        const whole = ease(camera.ease ?? "smooth", MathUtils.clamp(t, 0, 1));
        let i = 0;
        while (i < keys.length - 2 && whole > keys[i + 1]!.t) i += 1;
        const next = Math.min(i + 1, keys.length - 1);
        const span = keys[next]!.t - keys[i]!.t;
        const part = span > 0 ? MathUtils.clamp((whole - keys[i]!.t) / span, 0, 1) : 0;
        // A curve through the keys. The mirrored end points keep two keys on a straight line.
        const curve = (points: Vector3[]) => {
          const b = points[i]!;
          const c = points[next]!;
          const a = points[i - 1] ?? b.clone().multiplyScalar(2).sub(c);
          const d = points[next + 1] ?? c.clone().multiplyScalar(2).sub(b);
          return next === i ? b.clone() : new Vector3(catmull(a.x, b.x, c.x, d.x, part), catmull(a.y, b.y, c.y, d.y, part), catmull(a.z, b.z, c.z, d.z, part));
        };
        eye = curve(eyes);
        look = curve(looks);
        const value = (read: (key: PathKey) => number) => read(keys[i]!) + (read(keys[next]!) - read(keys[i]!)) * part;
        fov = value((key) => key.fov ?? world.lens);
        roll = value((key) => key.roll ?? 0);
      } else if (camera.type === "orbit") {
        look = this.anchor(camera.around, "around");
        const angle = (camera.from + (camera.to - camera.from) * t) * MathUtils.DEG2RAD;
        const radius = pair(camera.radius, t);
        eye = this.free(look, look.clone().add(new Vector3(Math.sin(angle) * radius, pair(camera.height, t), Math.cos(angle) * radius)));
      } else {
        const person = world.person(camera.of);
        const { right = 0.55, up = 1.75, back = 2.2, lag = 0.12 } = camera;
        const { x, y, z, yaw, pitch } = person;
        const side = new Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
        const ahead = new Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
        const shoulder = new Vector3(x, y + up - 0.5 * person.crouch, z).addScaledVector(side, right);
        const wantEye = shoulder.clone().addScaledVector(ahead, -back);
        const wantLook = back < 0 ? new Vector3(x, y + CHEST, z) : shoulder.clone().addScaledVector(ahead, 8).add(new Vector3(0, Math.tan(pitch) * 8 - 0.4, 0));
        const keep = lag > 0 && this.followEye ? 0.5 ** (seconds / lag) : 0;
        this.followEye = wantEye.lerp(this.followEye ?? wantEye, keep);
        this.followLook = wantLook.lerp(this.followLook ?? wantLook, keep);
        eye = this.free(new Vector3(x, y + 1.5 - 0.5 * person.crouch, z), this.followEye);
        look = this.followLook;
      }
      turn = new Quaternion().setFromRotationMatrix(lookMatrix(eye, look));
    }
    const hand = (this.shake.hand ?? 0) * 0.011;
    const shots = (this.shake.shots ?? 0) * 0.02 * this.kick;
    const wobble = (channel: number) => hand * (noise(this.time * 0.9, channel) + 0.35 * noise(this.time * 2.7, channel + 10)) + shots * noise(this.time * 24, channel + 20);
    turn.multiply(new Quaternion().setFromEuler(new Euler(wobble(1), wobble(2), wobble(3) * 0.6 + roll * MathUtils.DEG2RAD, "YXZ")));
    return { eye, turn, fov };
  }
}

function lookMatrix(eye: Vector3, look: Vector3) {
  return new Matrix4().lookAt(eye, look, UP);
}
