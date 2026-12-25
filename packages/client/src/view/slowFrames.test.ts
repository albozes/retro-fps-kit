import { expect, it } from "vitest";
import { SlowFrames } from "./slowFrames.ts";

const settings = { belowFps: 24, seconds: 3, settleSeconds: 2, pauseSeconds: 5 };

/** Runs frames with a fixed gap for some seconds. Gives how often the window was slow. */
function run(watch: SlowFrames, from: number, gapMs: number, seconds: number): { slow: number; now: number } {
  let slow = 0;
  let now = from;
  for (; now <= from + seconds * 1000; now += gapMs) if (watch.frame(now)) slow += 1;
  return { slow, now };
}

it("a fast device is never slow", () => {
  expect(run(new SlowFrames(settings), 0, 1000 / 60, 30).slow).toBe(0);
});

it("a device at 1 frame per second is slow after the settle time and one window", () => {
  const watch = new SlowFrames(settings);
  expect(run(watch, 0, 1000, 4).slow).toBe(0);
  expect(run(watch, 5000, 1000, 2).slow).toBe(1);
});

it("slow frames after a reset do not count", () => {
  const watch = new SlowFrames(settings);
  let { now } = run(watch, 0, 1000 / 60, 10);
  watch.reset();
  // Shader compile: one second of 200 ms frames, then fast again.
  ({ now } = run(watch, now, 200, 1));
  expect(run(watch, now, 1000 / 60, 10).slow).toBe(0);
});

it("a hidden page is not a slow frame", () => {
  const watch = new SlowFrames(settings);
  const { now } = run(watch, 0, 1000 / 60, 10);
  expect(watch.frame(now + 60_000)).toBe(false);
  expect(run(watch, now + 60_000, 1000 / 60, 10).slow).toBe(0);
});
