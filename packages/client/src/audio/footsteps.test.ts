import { describe, expect, test } from "vitest";
import tuning from "../data/footsteps.json" with { type: "json" };
import type { Level } from "@kit/sim";
import { FootstepTracker, Footsteps, sampleCurve, stepDistanceVolume, surfaceOf, surfaceSound } from "./footsteps.ts";
import type { StepEvent, Stepper, Walker } from "./footsteps.ts";

const FRAME = 1 / 60;
const RUN = 6.6;

/** Runs the tracker for some seconds at one state. Gives each event with its time. */
function run(tracker: FootstepTracker, walker: Walker, seconds: number, start = 0): { time: number; event: StepEvent }[] {
  const out: { time: number; event: StepEvent }[] = [];
  for (let t = FRAME; t <= seconds + 1e-9; t += FRAME) {
    for (const event of tracker.update(walker, FRAME)) out.push({ time: start + t, event });
  }
  return out;
}

const moving = (speed: number): Walker => ({ vx: 0, vz: -speed, onGround: true, alive: true });
const still: Walker = moving(0);
const air: Walker = { vx: 0, vz: -RUN, onGround: false, alive: true };

describe("sampleCurve", () => {
  test("gives the line between two points and the end values outside", () => {
    const curve = [[0, 1], [2, 3]];
    expect(sampleCurve(curve, -1)).toBe(1);
    expect(sampleCurve(curve, 1)).toBe(2);
    expect(sampleCurve(curve, 5)).toBe(3);
  });
});

describe("FootstepTracker", () => {
  test("a player who stands still makes no sound", () => {
    expect(run(new FootstepTracker(), still, 2)).toEqual([]);
  });

  test("the first step comes soon after the start, then the steps keep the running beat", () => {
    const steps = run(new FootstepTracker(), moving(RUN), 2);
    const beat = 1 / sampleCurve(tuning.stepsPerSecond, RUN);
    expect(steps[0]!.time).toBeLessThan(0.2);
    expect(steps.length).toBe(1 + Math.floor((2 - steps[0]!.time) / beat));
    for (let i = 1; i < steps.length; i += 1) expect(steps[i]!.time - steps[i - 1]!.time).toBeCloseTo(beat, 1);
    expect(steps.every(({ event }) => event.kind === "step" && event.volume === 1)).toBe(true);
  });

  test("a slow walk has fewer and softer steps than a run", () => {
    const walk = run(new FootstepTracker(), moving(1.2), 3);
    const sprint = run(new FootstepTracker(), moving(RUN), 3);
    expect(walk.length).toBeLessThan(sprint.length / 1.5);
    expect(walk[0]!.event.volume).toBeLessThan(0.6);
  });

  test("a stop in the middle of a stride sets the trailing foot down, a stop just after a step does not", () => {
    const beat = 1 / sampleCurve(tuning.stepsPerSecond, RUN);
    /** Runs until the third step, then on for a share of the next stride, then stops. */
    const stopAfter = (share: number) => {
      const tracker = new FootstepTracker();
      let steps = 0;
      while (steps < 3) steps += tracker.update(moving(RUN), FRAME).length;
      run(tracker, moving(RUN), beat * share);
      return run(tracker, still, 0.5);
    };
    const middle = stopAfter(0.6);
    expect(middle.map(({ event }) => event.kind)).toEqual(["settle"]);
    expect(middle[0]!.event.volume).toBeCloseTo(tuning.settle.volume, 5);
    expect(stopAfter(0.1)).toEqual([]);
  });

  test("a speed near the start limit does not start and stop the walk at each frame", () => {
    const tracker = new FootstepTracker();
    run(tracker, moving(1), 1);
    const events: StepEvent[] = [];
    for (let i = 0; i < 120; i += 1) events.push(...tracker.update(moving(i % 2 ? 0.5 : 0.7), FRAME));
    expect(events.filter((event) => event.kind === "settle")).toEqual([]);
  });

  test("a jump ends with a landing, and a short drop from a stair step does not", () => {
    const tracker = new FootstepTracker();
    run(tracker, moving(RUN), 1);
    run(tracker, air, 0.7);
    const landing = tracker.update(moving(RUN), FRAME);
    expect(landing.map((event) => event.kind)).toEqual(["land"]);
    expect(landing[0]!.volume).toBeCloseTo(sampleCurve(tuning.land.volumeByAirSeconds, 0.7), 1);

    const stairs = new FootstepTracker();
    run(stairs, moving(RUN), 1);
    run(stairs, air, 0.1);
    expect(stairs.update(moving(RUN), FRAME).some((event) => event.kind === "land")).toBe(false);
  });

  test("a dead player makes no steps", () => {
    expect(run(new FootstepTracker(), { ...moving(RUN), alive: false }, 2)).toEqual([]);
  });
});

describe("stepDistanceVolume", () => {
  test("full near the listener, softer further away, silent from the limit", () => {
    expect(stepDistanceVolume(1)).toBe(1);
    expect(stepDistanceVolume(10)).toBeLessThan(stepDistanceVolume(5));
    expect(stepDistanceVolume(tuning.otherPlayers.silentFromMeters)).toBe(0);
    expect(stepDistanceVolume(100)).toBe(0);
  });
});

describe("Footsteps", () => {
  const at = (id: number, x: number, walker: Walker): Stepper => ({ id, x, y: 0, z: 0, ...walker });

  function collect(audible = true) {
    const calls: { group: string; volume: number; rate: number; delay: number }[] = [];
    const footsteps = new Footsteps({ step: (group, volume, rate, delay) => calls.push({ group, volume, rate, delay }) }, () => 0.5);
    return { calls, footsteps, audible };
  }

  test("the own steps and the steps of a near player play, a far player is silent", () => {
    const { calls, footsteps } = collect();
    for (let i = 0; i < 60; i += 1) {
      footsteps.update(at(1, 0, moving(RUN)), [at(2, 4, moving(RUN)), at(3, 50, moving(RUN))], FRAME, true);
    }
    expect(calls.length).toBeGreaterThanOrEqual(6);
    expect(calls.every((call) => call.group === surfaceSound("default").group && call.rate === 1)).toBe(true);
    const volumes = new Set(calls.map((call) => call.volume.toFixed(3)));
    expect(volumes).toEqual(new Set(["1.000", stepDistanceVolume(4).toFixed(3)]));
  });

  test("a landing plays both feet, the second one a moment later", () => {
    const { calls, footsteps } = collect();
    const own = (walker: Walker) => footsteps.update(at(1, 0, walker), [], FRAME, true);
    own(still);
    for (let i = 0; i < 40; i += 1) own({ ...still, onGround: false });
    own(still);
    expect(calls.map((call) => call.delay)).toEqual([0, tuning.land.secondFootSeconds]);
  });

  test("a step in water uses the water sound, a step out of water the default sound", () => {
    const pool: Level = {
      id: "pool",
      boxes: [{ kind: "floor", min: [-20, -1, -20], max: [20, 0, 20] }],
      spawns: [{ position: [0, 0, 0], yaw: 0 }],
      water: [{ name: "WATER_1", min: [5, -0.1, -5], max: [15, 0.3, 5] }],
    };
    expect(surfaceOf({ x: 10, y: 0, z: 0, onGround: true }, pool)).toBe("water");
    expect(surfaceOf({ x: 0, y: 0, z: 0, onGround: true }, pool)).toBe("default");
    expect(surfaceOf({ x: 10, y: 1, z: 0, onGround: false }, pool)).toBe("default");
    expect(surfaceOf({ x: 10, y: 0, z: 0, onGround: true }, undefined)).toBe("default");

    const { calls, footsteps } = collect();
    for (let i = 0; i < 60; i += 1) footsteps.update(at(1, 10, moving(RUN)), [], FRAME, true, pool);
    const wet = calls.length;
    for (let i = 0; i < 60; i += 1) footsteps.update(at(1, 0, moving(RUN)), [], FRAME, true, pool);
    expect(wet).toBeGreaterThanOrEqual(2);
    expect(calls.length).toBeGreaterThan(wet);
    const water = surfaceSound("water");
    expect(calls.slice(0, wet).every((call) => call.group === water.group && call.rate === water.rate)).toBe(true);
    expect(calls.slice(wet).every((call) => call.group === surfaceSound("default").group && call.rate === 1)).toBe(true);
    // Water has its own recorded steps.
    expect(water.group).not.toBe(surfaceSound("default").group);
  });

  test("a menu silences the steps, but the trackers go on", () => {
    const { calls, footsteps } = collect();
    for (let i = 0; i < 60; i += 1) footsteps.update(at(1, 0, moving(RUN)), [], FRAME, false);
    expect(calls).toEqual([]);
  });
});
