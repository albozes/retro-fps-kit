/**
 * Holds a smooth frame rate with the number of pixels. When a window of play is below the limit, the picture gets a
 * little fewer pixels (`steps`, shares of the full height). On a screen with a high pixel density this is hard to see,
 * and a notebook without a fan gets slower when it is warm (a large level on an M4 MacBook Air, 2026-12-23).
 *
 * A step that does not make the game faster goes back, and the search ends: then the processor is the limit, or the
 * browser draws at most 30 frames per second (battery saver).
 */
export interface SharpnessSettings {
  readonly belowFps: number;
  /** The window, in seconds. */
  readonly seconds: number;
  /** The time after a change that does not count, in seconds. */
  readonly settleSeconds: number;
  /** A longer gap between two frames is a hidden page, not a slow frame. */
  readonly pauseSeconds: number;
  /** The frame rate must grow by this share, or the step goes back. */
  readonly gain: number;
  /** Shares of the full picture height, from sharp to soft. The first one is 1. */
  readonly steps: readonly number[];
}

export class Sharpness {
  private index = 0;
  private waited = 0;
  private time = 0;
  private frames = 0;
  private last: number | undefined;
  /** The frame rate before the last step down. */
  private before: number | undefined;
  private ended = false;
  private readonly settings: SharpnessSettings;

  constructor(settings: SharpnessSettings) {
    this.settings = settings;
  }

  /** The share of the full picture height. */
  get share(): number {
    return this.settings.steps[this.index]!;
  }

  /** True when no other step can help. Then a lower picture quality is the next measure (slowFrames.ts). */
  get done(): boolean {
    return this.ended || this.index === this.settings.steps.length - 1;
  }

  /** The time does not run on (a pause, the loading screen). The share stays. */
  rest(): void {
    this.waited = 0;
    this.time = 0;
    this.frames = 0;
    this.last = undefined;
  }

  /** A new level or a new picture quality: the full picture again. */
  restart(): void {
    this.rest();
    this.index = 0;
    this.before = undefined;
    this.ended = false;
  }

  /** Call it for each frame of play, with the clock in milliseconds. `true`: `share` has changed. */
  frame(now: number): boolean {
    const { belowFps, seconds, settleSeconds, pauseSeconds, gain, steps } = this.settings;
    const gap = this.last === undefined ? 0 : (now - this.last) / 1000;
    this.last = now;
    if (this.ended || gap <= 0) return false;
    if (gap > pauseSeconds) {
      this.rest();
      return false;
    }
    if (this.waited < settleSeconds) {
      this.waited += gap;
      return false;
    }
    this.time += gap;
    this.frames += 1;
    if (this.time < seconds) return false;
    const fps = this.frames / this.time;
    this.time = 0;
    this.frames = 0;
    const { before } = this;
    this.before = undefined;
    if (before !== undefined && fps < before * (1 + gain)) {
      this.ended = true;
      this.index -= 1;
      return true;
    }
    if (fps >= belowFps || this.index === steps.length - 1) return false;
    this.before = fps;
    this.index += 1;
    this.waited = 0;
    return true;
  }
}
