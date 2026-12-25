import { expect, it } from "vitest";
import tuning from "@game/data/world.json" with { type: "json" };
import { TICK_RATE, TICK_SECONDS, createFixedClock } from "./fixedClock.ts";

it("gives the same tick count for different frame rates", () => {
  for (const fps of [30, 60, 144]) {
    const clock = createFixedClock();
    let ticks = 0;
    for (let i = 0; i < fps * 10; i += 1) ticks += clock.advance(1 / fps);
    expect(Math.abs(ticks - TICK_RATE * 10), `${fps} fps`).toBeLessThanOrEqual(1);
  }
});

it("drops the time above the limit after a long pause", () => {
  const clock = createFixedClock();
  expect(clock.advance(60)).toBe(tuning.maxTicksPerAdvance);
  expect(clock.advance(TICK_SECONDS)).toBe(1);
});
