import tuning from "@game/data/world.json" with { type: "json" };

export const TICK_RATE = tuning.tickRate;
export const TICK_SECONDS = 1 / TICK_RATE;

export interface FixedClock {
  /** Gives the number of ticks to run for the elapsed time. */
  advance(elapsedSeconds: number): number;
  /** Gives the part of the next tick that has passed, from 0 to 1. */
  fraction(): number;
}

/**
 * Converts variable frame times into a fixed number of ticks.
 * After a long pause (for example a hidden tab), it drops the time above the limit.
 */
export function createFixedClock(): FixedClock {
  let remainder = 0;
  return {
    advance(elapsedSeconds) {
      remainder += Math.max(0, elapsedSeconds);
      // The small value corrects floating-point error at exact tick borders.
      const due = Math.floor(remainder / TICK_SECONDS + 1e-9);
      if (due > tuning.maxTicksPerAdvance) {
        remainder = 0;
        return tuning.maxTicksPerAdvance;
      }
      remainder = Math.max(0, remainder - due * TICK_SECONDS);
      return due;
    },
    fraction: () => Math.min(1, remainder / TICK_SECONDS),
  };
}

export function secondsToTicks(seconds: number): number {
  return Math.max(1, Math.round(seconds * TICK_RATE));
}
