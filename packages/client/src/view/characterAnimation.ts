import { wrapAngle } from "@kit/sim";
import type { BodyAct } from "@kit/sim";
import tuning from "../data/animation.json" with { type: "json" };
import acts from "@game/data/view/acts.json" with { type: "json" };
import type { ClipName } from "./rig.ts";

const DEGREES = Math.PI / 180;

export type BaseClip = "idle" | "walk" | "run" | "jump" | "death" | "crouch_idle" | "crouch_walk";

/** What a character does now. All values come from the game state. */
export interface Motion {
  readonly vx: number;
  readonly vz: number;
  readonly onGround: boolean;
  readonly alive: boolean;
  readonly reloadTicks: number;
  /** The view direction. 0 looks to -Z, a positive value turns to the left. */
  readonly yaw: number;
  /** 0 stands, 1 crouches. Without it, the character stands. */
  readonly crouch?: number;
  /** The move of an enemy of a ride (pump, run, jump). It replaces the clip of the movement. */
  readonly act?: BodyAct;
}

interface ActClip {
  readonly clip: string;
  readonly time: string;
  readonly rate?: number;
  readonly strokeShift?: number;
  readonly handsFree?: boolean;
}

/** The clip of an act (`game/data/view/acts.json`), or undefined for an act without a clip. */
export function actClip(name: string): ActClip | undefined {
  return (acts.acts as Record<string, ActClip | undefined>)[name];
}

export interface Choice {
  readonly base: BaseClip | ClipName;
  /** Playback speed of the base clip. 1 is the speed in Blender. A negative rate plays it backward. */
  readonly rate: number;
  /** Turn of the legs from the view direction, in radians. The upper body turns back by the same angle. */
  readonly legYaw: number;
  /** Overlay clips that start in this frame. */
  readonly start: readonly ClipName[];
  /**
   * A fixed time in the base clip (an act): `share` of its length, or `seconds` from its start. The clip then
   * does not run on its own.
   */
  readonly at?: { readonly share: number } | { readonly seconds: number };
  /** The yaw of the body in an act with a facing (`BodyAct.face`, the pump beam). It replaces the view yaw. */
  readonly face?: number;
  /** The left hand leaves the weapon and follows the clip. */
  readonly handsFree?: boolean;
}

function clampRate(rate: number, max = tuning.maxRate): number {
  return Math.min(max, Math.max(tuning.minRate, rate));
}

/**
 * Selects the clips of one character from speed, ground contact and game events.
 * It has no 3D code, so a unit test can run it.
 */
export class AnimationPicker {
  /** The clip of a beaten character. A guard who sits down (dazed.ts) starts from his stance. */
  down: ClipName = "death";
  private airTime = 0;
  private reloading = false;
  private pending: ClipName[] = [];
  private backward = false;
  private legYaw = 0;
  /** Seconds since the last shot. */
  private sinceFire = Infinity;
  private readonly legShare: number;

  /** `legShare`: the leg length relative to the shared body. Short legs make smaller steps, so they step faster. */
  constructor(legShare = 1) {
    this.legShare = legShare;
  }

  /** The character fired a shot. */
  fire(): void {
    this.pending.push("fire");
    this.sinceFire = 0;
  }

  /** A shot hit the character. */
  hit(zone: "head" | "body" | "limb"): void {
    this.pending.push(`hit_${zone}`);
  }

  update(motion: Motion, seconds: number): Choice {
    const start = this.pending;
    this.pending = [];
    this.sinceFire += seconds;
    const reloading = motion.alive && motion.reloadTicks > 0;
    if (reloading && !this.reloading) start.push("reload");
    this.reloading = reloading;

    if (!motion.alive) {
      this.airTime = 0;
      this.legYaw = 0;
      // A dead character does not react to hits.
      return { base: this.down, rate: 1, legYaw: 0, start: [] };
    }
    // A short time in the air (a step down) is not a jump.
    this.airTime = motion.onGround ? 0 : this.airTime + seconds;
    if (this.airTime > tuning.airSeconds) return { base: "jump", rate: 1, legYaw: this.turnLegs(0, seconds), start };
    const act = motion.act && actClip(motion.act.name);
    // A rider that just fired shows the normal aim pose. A boarder keeps his run and jump.
    if (act && motion.act && !(act.time === "stroke" && this.sinceFire < acts.aimHoldSeconds)) {
      const at = act.time === "stroke" ? { share: (((motion.act.time + (act.strokeShift ?? 0)) % 1) + 1) % 1 } : { seconds: motion.act.time * (act.rate ?? 1) };
      const face = motion.act.face === undefined ? {} : { face: motion.act.face };
      return { base: act.clip as ClipName, rate: 1, legYaw: this.turnLegs(0, seconds), start, at, ...(act.handsFree ? { handsFree: true } : {}), ...face };
    }

    const speed = Math.hypot(motion.vx, motion.vz);
    const crouched = (motion.crouch ?? 0) >= tuning.crouch.from;
    if (speed < tuning.walkFromSpeed) {
      return { base: crouched ? "crouch_idle" : "idle", rate: 1, legYaw: this.turnLegs(0, seconds), start };
    }
    const base = crouched ? "crouch_walk" : speed >= tuning.runFromSpeed ? "run" : "walk";
    const clipSpeed = { crouch_walk: tuning.crouch.walkClipSpeed, run: tuning.runClipSpeed, walk: tuning.walkClipSpeed }[base];
    // The direction of motion relative to the view: 0 is forward, a positive value is to the left.
    const heading = wrapAngle(Math.atan2(-motion.vx, -motion.vz) - motion.yaw);
    const turn = Math.abs(heading);
    if (turn > tuning.legTurn.backFromDegrees * DEGREES) this.backward = true;
    else if (turn < tuning.legTurn.forwardFromDegrees * DEGREES) this.backward = false;
    // Backward, the legs face the other way and play the clip in reverse.
    const legs = this.backward ? wrapAngle(heading - Math.PI) : heading;
    const max = tuning.legTurn.maxDegrees * DEGREES;
    const rate = clampRate(speed / (clipSpeed * this.legShare), crouched ? tuning.crouch.maxRate : tuning.maxRate) * (this.backward ? -1 : 1);
    return { base, rate, legYaw: this.turnLegs(Math.min(max, Math.max(-max, legs)), seconds), start };
  }

  /** Moves the leg turn smoothly to the target angle. */
  private turnLegs(target: number, seconds: number): number {
    this.legYaw += (target - this.legYaw) * Math.min(1, seconds * tuning.legTurn.rate);
    return this.legYaw;
  }
}
