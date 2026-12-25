import type { SceneData, Vec3 } from "@kit/sim";
import type { Shake, ShotCamera } from "./camera.ts";
import type { PartMove } from "./moves.ts";

/** One camera view of a part of a scene. */
export interface Shot {
  /** Seconds of the scene. */
  readonly from: number;
  readonly to: number;
  readonly camera: ShotCamera;
  readonly shake?: Shake;
  /**
   * The speed of the action: 1 is real time, 0.25 is slow motion, 0 stops the action while the camera moves on.
   * A list has [second of the scene, speed] entries. The speed changes softly between them.
   */
  readonly speed?: number | readonly (readonly [number, number])[];
  /** Holds the action at the end of the shot for these seconds. The camera moves on. */
  readonly hold?: number;
  /** Hides the weapon of an `eyes` camera. */
  readonly noWeapon?: boolean;
  /** An `eyes` camera shows the white hit flash of the game. This leaves it out. */
  readonly noFlash?: boolean;
  /** The people of the level who speak or hold a pose stand at their places (`LevelNpc`). With the HUD, the nearest one speaks, as in the game. Only for an `eyes` camera. */
  readonly friends?: boolean;
  /** Moves the weapon of an `eyes` camera to the left, in meters. A tall picture would cut it off. */
  readonly weaponLeft?: number;
  /** People that the picture does not show. */
  readonly hide?: readonly string[];
}

/** Another framing of a shot. The action and its times stay. The camera values go over those of the shot. */
export interface ShotChange {
  readonly camera?: Partial<ShotCamera>;
  readonly weaponLeft?: number;
}

export function changeShot(shot: Shot, { camera, weaponLeft }: ShotChange): Shot {
  return { ...shot, camera: { ...shot.camera, ...camera } as ShotCamera, ...(weaponLeft === undefined ? {} : { weaponLeft }) };
}

/** A scene file: the action and the cameras that film it. */
export interface SceneFile extends SceneData {
  readonly shots: Readonly<Record<string, Shot>>;
  /** Parts of the level model that move, for example a car. */
  readonly moves?: readonly PartMove[];
  /** The roll of film of the mode Exclusive lies at this place of the floor. */
  readonly film?: Vec3;
}

const SLOWEST = 0.02;

export function speedAt(shot: Shot, second: number): number {
  const { speed = 1 } = shot;
  if (typeof speed === "number") return Math.max(SLOWEST, speed);
  let [before, after] = [speed[0]!, speed[0]!];
  for (const key of speed) {
    after = key;
    if (key[0] >= second) break;
    before = key;
  }
  const span = after[0] - before[0];
  const part = span > 0 ? Math.min(1, Math.max(0, (second - before[0]) / span)) : 1;
  return Math.max(SLOWEST, before[1] + (after[1] - before[1]) * part * part * (3 - 2 * part));
}

/** The scene time of each frame of a shot: the time warp and the hold are in it. */
export function frameTimes(shot: Shot, fps: number): number[] {
  if (!(shot.to > shot.from)) throw new Error(`A shot must end after its start (from ${shot.from}, to ${shot.to}).`);
  const times: number[] = [];
  // Small steps between the frames, so a fast change of the speed has the same length at each frame rate.
  const steps = 8;
  for (let time = shot.from; time < shot.to - 1e-9; ) {
    times.push(time);
    for (let i = 0; i < steps; i += 1) time += speedAt(shot, time) / fps / steps;
  }
  for (let i = 0; i < Math.round((shot.hold ?? 0) * fps); i += 1) times.push(shot.to);
  return times;
}
