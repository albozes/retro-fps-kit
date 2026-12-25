import { wading } from "@kit/sim";
import type { Level } from "@kit/sim";
import sfx from "@game/data/view/sfx.json" with { type: "json" };
import animation from "../data/animation.json" with { type: "json" };
import tuning from "../data/footsteps.json" with { type: "json" };
import type { Place } from "./spatial.ts";

/** A curve of [x, y] points. Between two points the value is on the straight line. Outside, it is the end value. */
export type Curve = readonly (readonly number[])[];

export function sampleCurve(curve: Curve, x: number): number {
  const first = curve[0];
  const last = curve[curve.length - 1];
  if (!first || !last) throw new Error("The curve has no points.");
  if (x <= first[0]!) return first[1]!;
  for (let i = 1; i < curve.length; i += 1) {
    const [x0, y0] = curve[i - 1]!;
    const [x1, y1] = curve[i]!;
    if (x <= x1!) return y0! + ((y1! - y0!) * (x - x0!)) / (x1! - x0!);
  }
  return last[1]!;
}

export type Surface = "default" | "water";

export interface SurfaceSound {
  readonly group: string;
  /** The base rate of the steps: below 1 is slower and lower. */
  readonly rate: number;
}

/** The sound of the steps on a surface. */
export function surfaceSound(surface: Surface): SurfaceSound {
  return { group: sfx.steps[surface], rate: tuning.surfaces[surface].rate };
}

/** The surface under a player. It uses the same water test as the sim (`wading`). */
export function surfaceOf(player: { x: number; y: number; z: number; onGround: boolean }, level: Level | undefined): Surface {
  return level !== undefined && wading(player, level) ? "water" : "default";
}

/** What the footsteps need of a player. All values come from the game state. */
export interface Walker {
  readonly vx: number;
  readonly vz: number;
  readonly onGround: boolean;
  readonly alive: boolean;
}

/**
 * `step`: one foot comes down while the player moves.
 * `settle`: the trailing foot comes down when the player stops.
 * `land`: both feet come down after a jump or a fall.
 */
export interface StepEvent {
  readonly kind: "step" | "settle" | "land";
  /** 0 to 1, before the distance and the mix. */
  readonly volume: number;
}

/**
 * Gives the footstep events of one player from its speed and ground contact.
 * The phase runs from 0 to 1 for each step. It advances only on the ground, faster at a higher speed.
 * It has no audio code, so a unit test can run it.
 */
export class FootstepTracker {
  private phase = 0;
  private moving = false;
  private airSeconds = 0;
  private lastVolume = 0;

  update(walker: Walker, seconds: number): StepEvent[] {
    if (!walker.alive) {
      this.moving = false;
      this.airSeconds = 0;
      return [];
    }
    if (!walker.onGround) {
      this.airSeconds += seconds;
      return [];
    }
    const events: StepEvent[] = [];
    // A short time in the air (a step down a stair) is not a landing. The walk goes on.
    const landed = this.airSeconds >= tuning.land.minAirSeconds;
    if (landed) {
      events.push({ kind: "land", volume: sampleCurve(tuning.land.volumeByAirSeconds, this.airSeconds) });
      this.phase = tuning.land.phaseAfter;
    }
    this.airSeconds = 0;

    const speed = Math.hypot(walker.vx, walker.vz);
    // Two speeds make a band, so a stick near the limit does not start and stop the walk at each frame.
    if (speed < (this.moving ? tuning.stopBelowSpeed : animation.walkFromSpeed)) {
      if (this.moving && !landed && this.phase >= tuning.settle.minPhase) {
        events.push({ kind: "settle", volume: this.lastVolume * tuning.settle.volume });
      }
      this.moving = false;
      return events;
    }
    // The first step comes soon after the start: the body leans and one foot goes forward at once.
    if (!this.moving && !landed) this.phase = tuning.firstStepPhase;
    this.moving = true;
    this.phase += sampleCurve(tuning.stepsPerSecond, speed) * seconds;
    if (this.phase >= 1) {
      this.phase %= 1;
      this.lastVolume = sampleCurve(tuning.volumeBySpeed, speed);
      events.push({ kind: "step", volume: this.lastVolume });
    }
    return events;
  }
}

/** The volume of the steps of another player: full near the listener, softer with the distance, silent far away. */
export function stepDistanceVolume(meters: number): number {
  const { fullVolumeMeters, silentFromMeters, fadeShare } = tuning.otherPlayers;
  const fade = Math.min(1, Math.max(0, (silentFromMeters - meters) / (silentFromMeters * fadeShare)));
  return Math.min(1, fullVolumeMeters / Math.max(meters, 0.001)) * fade;
}

/** Where the footsteps go. The sound engine plays them. */
export interface StepSink {
  /**
   * `rate` changes the speed and the pitch a little, so no two steps sound the same.
   * `at` is the place of another player. The own steps have none.
   */
  step(group: string, volume: number, rate: number, delaySeconds: number, at?: Place): void;
}

export interface Stepper extends Walker {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** Keeps one tracker for each player and plays their steps. */
export class Footsteps {
  private readonly trackers = new Map<number, FootstepTracker>();
  private readonly sink: StepSink;
  private readonly random: () => number;

  constructor(sink: StepSink, random: () => number = Math.random) {
    this.sink = sink;
    this.random = random;
  }

  /**
   * `own` is the listener. When `audible` is false (a menu is open), the trackers still run, so the
   * steps do not all come at once when the menu closes.
   */
  update(own: Stepper, others: readonly Stepper[], seconds: number, audible: boolean, level?: Level): void {
    const seen = new Set<number>();
    for (const player of [own, ...others]) {
      seen.add(player.id);
      let tracker = this.trackers.get(player.id);
      if (!tracker) {
        tracker = new FootstepTracker();
        this.trackers.set(player.id, tracker);
      }
      const events = tracker.update(player, seconds);
      if (!audible || events.length === 0) continue;
      const scale =
        player === own ? 1 : stepDistanceVolume(Math.hypot(player.x - own.x, player.y - own.y, player.z - own.z));
      if (scale <= 0) continue;
      const sound = surfaceSound(surfaceOf(player, level));
      for (const event of events) this.play(event, scale, sound, player === own ? undefined : player);
    }
    for (const id of this.trackers.keys()) if (!seen.has(id)) this.trackers.delete(id);
  }

  private play(event: StepEvent, scale: number, sound: SurfaceSound, at: Place | undefined): void {
    const { group } = sound;
    const volume = event.volume * scale;
    const delay = event.kind === "settle" ? tuning.settle.delaySeconds : 0;
    this.sink.step(group, this.vary(volume), sound.rate * this.rate(), delay, at);
    if (event.kind === "land") {
      const second = volume * tuning.land.secondFootVolume;
      this.sink.step(group, this.vary(second), sound.rate * this.rate(), tuning.land.secondFootSeconds, at);
    }
  }

  private vary(volume: number): number {
    const db = (this.random() * 2 - 1) * tuning.variation.gainDb;
    return volume * 10 ** (db / 20);
  }

  private rate(): number {
    return 1 + (this.random() * 2 - 1) * tuning.variation.rate;
  }
}
