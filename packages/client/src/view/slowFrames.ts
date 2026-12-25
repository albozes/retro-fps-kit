/**
 * Finds a device that is too slow for the picture quality. A phone at the highest quality gave 1 frame per second
 *, and a player cannot reach the settings at that speed. The game then lowers the quality itself.
 *
 * The frame rate is the mean of one window of play time. The time after `reset` does not count: a new level or a new
 * quality compiles shaders, and these frames are slow on each device.
 */
export class SlowFrames {
  private waited = 0;
  private time = 0;
  private frames = 0;
  private last: number | undefined;
  private readonly settings: { readonly belowFps: number; readonly seconds: number; readonly settleSeconds: number; readonly pauseSeconds: number };

  /** belowFps: the limit. seconds: the window. settleSeconds: the time after `reset` that does not count. pauseSeconds: a longer gap is a hidden page, not a slow frame. */
  constructor(settings: SlowFrames["settings"]) {
    this.settings = settings;
  }

  /** Starts again: after a pause, a new level or a new picture quality. */
  reset(): void {
    this.waited = 0;
    this.time = 0;
    this.frames = 0;
    this.last = undefined;
  }

  /** Call it for each frame of play, with the clock in milliseconds. `true`: the last window was below the limit. */
  frame(now: number): boolean {
    const gap = this.last === undefined ? 0 : (now - this.last) / 1000;
    this.last = now;
    if (gap <= 0) return false;
    if (gap > this.settings.pauseSeconds) {
      this.reset();
      return false;
    }
    if (this.waited < this.settings.settleSeconds) {
      this.waited += gap;
      return false;
    }
    this.time += gap;
    this.frames += 1;
    if (this.time < this.settings.seconds) return false;
    const slow = this.frames / this.time < this.settings.belowFps;
    this.time = 0;
    this.frames = 0;
    return slow;
  }
}
