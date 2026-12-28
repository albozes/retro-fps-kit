// Camera moments: the game takes the view of the player for some seconds, for example to wake up in a bed, to look at a
// machine that starts, or to fly away at the end. A moment is data (`game/data/view/moments.json`): a list of keys with a
// place, a direction and how far the eyes are open. The player does not move in this time. This file needs no 3D code,
// so a tool can run it.
import data from "@game/data/view/moments.json" with { type: "json" };
import type { Vec3 } from "@kit/sim";

export interface MomentKey {
  /** Seconds since the start of the moment. */
  readonly at: number;
  /** The place of the eye in the level, in meters. Without it, the eye of the player. */
  readonly place?: readonly [number, number, number];
  /** Moves the eye by this much more, in meters of the level. */
  readonly by?: readonly [number, number, number];
  /** Degrees. yaw 0 looks north, 90 west. Without them, the look of the player. */
  readonly yaw?: number;
  readonly pitch?: number;
  /** The head leans to the left, in degrees. */
  readonly roll?: number;
  /** 0: the eyes are closed. 1 (or nothing): open. */
  readonly eyes?: number;
  /** How the view comes to this key: `soft` (slow start and slow end), `in` (faster and faster) or `even`. */
  readonly ease?: "soft" | "in" | "even";
  /** The camera shakes from this key on, in meters. */
  readonly shake?: number;
}

/** One quiet view of a moment in a headset. A camera that moves by itself makes people sick, so the picture goes to black, and the next view stands still. */
export interface Still {
  readonly seconds: number;
  readonly place: readonly [number, number, number];
  /** Degrees, as in a key. The head turns freely from there. */
  readonly yaw: number;
  /** The controllers shake this much, 0 to 1. It starts with the sound of the moment. */
  readonly rumble?: number;
}

export interface Moment {
  /** The same moment in a headset. Without it, a headset skips the moment. */
  readonly headset?: readonly Still[];
  /** `start`: a mission starts. `won`: the mission is won. `object:<id>`: the player finished this object. Without it, only a module starts it. */
  readonly on?: string;
  /** Only in this level. */
  readonly level?: string;
  /** false: a key or a click does not end it. */
  readonly skip?: boolean;
  /** A sound of the moment: a group of the sound files, its volume from 0 to 1, and the second when it starts (`at`, without it 0). In a headset it starts when the picture is black for the first time. */
  readonly sound?: { readonly group: string; readonly volume: number; readonly at?: number };
  /** A door of the level that is open closes again from the second `at` on. A headset closes it when the picture is black for the first time. */
  readonly shuts?: { readonly object: string; readonly at: number };
  readonly keys: readonly MomentKey[];
}

export interface EyePose {
  readonly eye: Vec3;
  /** Radians. */
  readonly yaw: number;
  readonly pitch: number;
  readonly roll: number;
  readonly eyes: number;
}

/** What a headset shows of a moment. `index` -1: still the view of the player, on the way to black. */
export interface StillPose {
  readonly index: number;
  readonly still: Still | undefined;
  /** 0: the full picture. 1: black. */
  readonly dark: number;
  /** The controllers shake now, 0 to 1. */
  readonly rumble?: number;
  readonly ended: boolean;
}

/** The way to black, and the way back, in seconds. */
const FADE_SECONDS = 0.6;

/** The view of a headset at a time. It starts with the way to black, and it ends black. */
export function stillPose(stills: readonly Still[], seconds: number): StillPose {
  let from = FADE_SECONDS;
  if (seconds < from) return { index: -1, still: undefined, dark: Math.max(0, seconds / from), ended: false };
  for (const [index, still] of stills.entries()) {
    const at = seconds - from;
    if (at < still.seconds) return { index, still, dark: Math.max(0, 1 - at / FADE_SECONDS, 1 - (still.seconds - at) / FADE_SECONDS), ended: false };
    from += still.seconds;
  }
  return { index: stills.length - 1, still: stills.at(-1), dark: 1, ended: true };
}

export const moments = data.moments as unknown as Readonly<Record<string, Moment>>;

const RADIANS = Math.PI / 180;
const EASES: Readonly<Record<string, (part: number) => number>> = { soft: (t) => t * t * (3 - 2 * t), in: (t) => t * t, even: (t) => t };
const mix = (a: number, b: number, part: number): number => a + (b - a) * part;
const turn = (a: number, b: number, part: number): number => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * part;

/** The view of a moment at a time. `own`: the view of the player without the moment. */
export function momentPose({ keys }: Moment, seconds: number, own: { readonly eye: Vec3; readonly yaw: number; readonly pitch: number }): EyePose {
  const poseOf = ({ place = own.eye, by = [0, 0, 0], yaw, pitch, roll = 0, eyes = 1 }: MomentKey): EyePose => ({
    eye: [place[0] + by[0], place[1] + by[1], place[2] + by[2]],
    yaw: yaw === undefined ? own.yaw : yaw * RADIANS,
    pitch: pitch === undefined ? own.pitch : pitch * RADIANS,
    roll: roll * RADIANS,
    eyes,
  });
  const next = keys.findIndex(({ at }) => at > seconds);
  const last = keys[next < 0 ? keys.length - 1 : Math.max(0, next - 1)]!;
  let pose = poseOf(last);
  if (next > 0) {
    const key = keys[next]!;
    const to = poseOf(key);
    const part = EASES[key.ease ?? "soft"]!((seconds - last.at) / (key.at - last.at));
    pose = {
      eye: [mix(pose.eye[0], to.eye[0], part), mix(pose.eye[1], to.eye[1], part), mix(pose.eye[2], to.eye[2], part)],
      yaw: turn(pose.yaw, to.yaw, part),
      pitch: mix(pose.pitch, to.pitch, part),
      roll: mix(pose.roll, to.roll, part),
      eyes: mix(pose.eyes, to.eyes, part),
    };
  }
  const shake = last.shake ?? 0;
  return shake === 0 ? pose : { ...pose, eye: [pose.eye[0] + Math.sin(seconds * 71) * shake, pose.eye[1] + Math.sin(seconds * 53) * shake, pose.eye[2]] };
}

/** The seconds of the moment after the win of a level. 0 without one. The end screen waits for it. */
export function winSeconds(level: string, worn = false): number {
  const moment = Object.values(moments).find(({ on, level: only }) => on === "won" && (only ?? level) === level);
  if (worn) return moment?.headset?.reduce((sum, { seconds }) => sum + seconds, FADE_SECONDS) ?? 0;
  return moment?.keys.at(-1)?.at ?? 0;
}

/** The moment that plays now. */
export class Moments {
  private name: string | undefined;
  private seconds = 0;
  private sounded = false;
  private readonly held: { readonly name: string; readonly seconds?: number } | undefined;
  private readonly lids: HTMLElement;
  private readonly flag: string | null;
  private readonly cue: (group: string, volume: number) => void;

  /** `flag`: the debug launch flag `moment`. `off` plays none. `<name>@<seconds>` holds one at this time, for a picture. `<name>` plays it at the start. */
  constructor(lids: HTMLElement, flag: string | null, cue: (group: string, volume: number) => void) {
    this.lids = lids;
    this.cue = cue;
    this.flag = flag;
    if (flag === null || flag === "off") return;
    const [name, seconds] = flag.split("@");
    if (!Object.hasOwn(moments, name!)) throw new Error(`The flag "moment=${flag}" names no moment of view/moments.json. It has: ${Object.keys(moments).join(", ") || "none"}.`);
    this.held = { name: name!, ...(seconds === undefined ? {} : { seconds: Number(seconds) }) };
  }

  /** The address names a moment. */
  get forced(): boolean {
    return this.held !== undefined;
  }

  /** A moment plays, and the player does not control the hero. */
  get playing(): boolean {
    return this.name !== undefined;
  }

  /** Something happened: `start`, `won` or `object:<id>`. */
  trigger(on: string, level: string): void {
    if (this.flag === "off") return;
    if (this.held) {
      if (on === "start") this.play(this.held.name);
      return;
    }
    const found = Object.entries(moments).find(([, moment]) => moment.on === on && (moment.level ?? level) === level);
    if (found) this.play(found[0]);
  }

  play(name: string): void {
    if (!Object.hasOwn(moments, name)) throw new Error(`view/moments.json has no moment "${name}".`);
    const { sound, keys } = moments[name]!;
    if ((sound?.at ?? 0) > keys.at(-1)!.at) throw new Error(`The sound of the moment "${name}" in view/moments.json starts after its last key. Make "at" of the sound smaller.`);
    this.name = name;
    this.seconds = this.held?.seconds ?? 0;
    this.sounded = false;
    this.shutFrom = moments[name]!.shuts?.at ?? 0;
  }

  /** The id of the door that is shut now. */
  get shut(): string | undefined {
    const shuts = this.name === undefined ? undefined : moments[this.name]!.shuts;
    return shuts && this.seconds >= this.shutFrom ? shuts.object : undefined;
  }
  private shutFrom = 0;

  /** Starts the sound of the moment once, when its time has come. */
  private sound(from?: number): void {
    const { sound } = moments[this.name!]!;
    if (!sound || this.sounded || this.seconds < (from ?? sound.at ?? 0)) return;
    this.sounded = true;
    this.cue(sound.group, sound.volume);
  }

  /** A key or a click: the moment goes to its end. The first half second does not count, because it can be the click that started the game. */
  skip(): void {
    if (this.name === undefined || this.seconds < 0.5 || this.held?.seconds !== undefined || moments[this.name]!.on === "won" || moments[this.name]!.skip === false) return;
    this.seconds = moments[this.name]!.keys.at(-1)!.at;
    this.sounded = true;
  }

  clear(): void {
    this.name = undefined;
    this.show(1);
  }

  /** The moment has views for a headset. Without them, a headset skips it. */
  get forHeadset(): boolean {
    return this.name !== undefined && moments[this.name]!.headset !== undefined;
  }

  /** One frame in a headset. A moment of the win stays black until the end screen. */
  updateStill(seconds: number): StillPose | undefined {
    const stills = this.name === undefined ? undefined : moments[this.name]!.headset;
    if (!stills) return undefined;
    this.seconds += seconds;
    this.sound(FADE_SECONDS);
    this.shutFrom = FADE_SECONDS;
    const pose = stillPose(stills, this.seconds);
    if (!pose.ended || moments[this.name!]!.on === "won") return { ...pose, ended: false, ...(pose.still?.rumble && this.sounded ? { rumble: pose.still.rumble } : {}) };
    this.clear();
    return pose;
  }

  /** One frame. `seconds`: 0 holds it. `ended`: the player has the control again, with this look. A moment of the win keeps its last picture. */
  update(seconds: number, own: { readonly eye: Vec3; readonly yaw: number; readonly pitch: number }): (EyePose & { readonly ended: boolean }) | undefined {
    if (this.name === undefined) return undefined;
    const moment = moments[this.name]!;
    if (this.held?.seconds === undefined) this.seconds += seconds;
    this.sound();
    const pose = momentPose(moment, this.seconds, own);
    this.show(pose.eyes);
    const ended = this.held?.seconds === undefined && moment.on !== "won" && this.seconds >= moment.keys.at(-1)!.at;
    if (ended) this.clear();
    return { ...pose, ended };
  }

  /** The eyelids: a dark picture with an opening like an eye. */
  private show(open: number): void {
    this.lids.hidden = open >= 1;
    this.lids.style.setProperty("--open", String(Math.min(1, Math.max(0, open))));
  }
}
