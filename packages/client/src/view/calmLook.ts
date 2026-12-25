import { hash01 } from "@kit/sim";
import tuning from "../data/animation.json" with { type: "json" };

const DEGREES = Math.PI / 180;
const { look } = tuning.calm;

export interface HeadTurn {
  /** Radians. A positive value turns the head to the left. */
  readonly yaw: number;
  /** Radians. A positive value turns the head up. */
  readonly pitch: number;
}

const between = (range: readonly number[], part: number) => range[0]! + (range[1]! - range[0]!) * part;
const smooth = (part: number) => part * part * (3 - 2 * part);

/**
 * The head of a calm guard: it holds a direction for some seconds, then turns to a new one (`calm.look` in
 * animation.json). Each `centerEvery` glance looks straight ahead again. The seed gives each guard its own glances.
 * It has no 3D code, so a unit test can run it.
 */
export class CalmLook {
  private time = 0;
  private glance = 0;
  private from: HeadTurn = { yaw: 0, pitch: 0 };
  private to: HeadTurn = { yaw: 0, pitch: 0 };
  private turnStart: number;
  private readonly seed: number;

  constructor(seed: number) {
    this.seed = seed;
    // The first glance starts after a part of a hold, so guards do not all turn at the start of the level.
    this.turnStart = between(look.holdSeconds, this.roll(0)) * this.roll(1);
    this.to = this.next();
  }

  private roll(n: number): number {
    return hash01(this.seed, 1000 + this.glance * 8 + n);
  }

  /** The direction of the next glance. */
  private next(): HeadTurn {
    if (this.glance % look.centerEvery === look.centerEvery - 1) return { yaw: 0, pitch: 0 };
    const max = look.yawDegrees * DEGREES;
    const min = look.minChangeDegrees * DEGREES;
    let yaw = (this.roll(2) * 2 - 1) * max;
    // A glance that hardly moves looks like a twitch: move it to the other side of the last one.
    if (Math.abs(yaw - this.from.yaw) < min) yaw = this.from.yaw > 0 ? this.from.yaw - min * 1.5 : this.from.yaw + min * 1.5;
    yaw = Math.max(-max, Math.min(max, yaw));
    return { yaw, pitch: between(look.pitchDegrees, this.roll(3)) * DEGREES };
  }

  /** The head turn after `seconds` more. */
  update(seconds: number): HeadTurn {
    this.time += seconds;
    // A long frame (a tab in the background) can pass more than one glance.
    while (this.time >= this.turnStart + look.turnSeconds + between(look.holdSeconds, this.roll(4))) {
      this.turnStart += look.turnSeconds + between(look.holdSeconds, this.roll(4));
      this.glance += 1;
      this.from = this.to;
      this.to = this.next();
    }
    const part = smooth(Math.min(1, Math.max(0, (this.time - this.turnStart) / look.turnSeconds)));
    return {
      yaw: this.from.yaw + (this.to.yaw - this.from.yaw) * part,
      pitch: this.from.pitch + (this.to.pitch - this.from.pitch) * part,
    };
  }
}
