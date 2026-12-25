import { describe, expect, it } from "vitest";
import { createCrateWatch, createReloadWatch, distanceVolume, loopVolume, pickNext } from "./sfxRules.ts";

const clips = [1, 2, 3].map((n) => ({ name: `shot-${n}`, group: "shot", url: `${n}.mp3` }));

describe("pickNext", () => {
  it("never gives the same clip twice in a row, and uses all clips", () => {
    for (const set of [clips, clips.slice(0, 2)]) {
      let last: string | undefined;
      const used = new Set<string>();
      for (let i = 0; i < 500; i += 1) {
        const name = pickNext(set, last, Math.random).name;
        expect(name).not.toBe(last);
        used.add((last = name));
      }
      expect(used.size).toBe(set.length);
    }
  });

  it("gives the only clip of a group again", () => {
    expect(pickNext(clips.slice(0, 1), "shot-1", () => 0.5).name).toBe("shot-1");
  });
});

describe("distanceVolume", () => {
  it("is full near the listener, falls with the distance and stays audible", () => {
    expect(distanceVolume(0, 5, 0.1)).toBe(1);
    expect(distanceVolume(10, 5, 0.1)).toBe(0.5);
    expect(distanceVolume(500, 5, 0.1)).toBe(0.1);
  });
});

describe("createReloadWatch", () => {
  it("reports each reload once", () => {
    const watch = createReloadWatch();
    expect(watch([{ id: 1, reloadTicks: 5 }])).toEqual([]);
    expect(watch([{ id: 1, reloadTicks: 0 }])).toEqual([]);
    expect(watch([{ id: 1, reloadTicks: 30 }])).toEqual([1]);
    expect(watch([{ id: 1, reloadTicks: 29 }])).toEqual([]);
  });
});

describe("loopVolume", () => {
  it("is full near the place and 0 far away", () => {
    const sound = { volume: 0.5, fullVolumeMeters: 4, silentFromMeters: 20 };
    expect(loopVolume(2, sound)).toBe(0.5);
    expect(loopVolume(10, sound)).toBeLessThan(0.25);
    expect(loopVolume(10, sound)).toBeGreaterThan(0);
    expect(loopVolume(20, sound)).toBe(0);
  });
});

describe("createCrateWatch", () => {
  it("reports the opening once, and not the state at the first look", () => {
    const watch = createCrateWatch();
    const opened = (phase: string) => watch([{ id: 1, phase }, { id: 2 }]).map(({ id }) => id);
    expect(["rolling", "ready", "rolling", "rolling", "offer", "offer", "rest"].map(opened)).toEqual([[], [], [1], [], [], [], []]);
  });
});
