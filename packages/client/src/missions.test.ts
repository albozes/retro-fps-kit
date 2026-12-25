import { describe, expect, it } from "vitest";
import { clockText, missionIdOf, recordText, timesText } from "./missions.ts";

describe("mission results", () => {
  it("gives the id of the mission of a level", () => {
    expect(missionIdOf("start")).toBe("start");
    expect(missionIdOf("nowhere")).toBeUndefined();
  });

  it("names a record and a beaten target", () => {
    const run = { best: 90, target: 105 };
    expect(recordText({ ...run, isRecord: true, targetBeaten: true })).toBe("New record! Target beaten!");
    expect(recordText({ ...run, isRecord: true, targetBeaten: false })).toBe("New record!");
    expect(recordText({ ...run, isRecord: false, targetBeaten: true })).toBe("Target beaten!");
    expect(recordText({ ...run, isRecord: false, targetBeaten: false })).toBeUndefined();
  });

  it("shows only the times that exist", () => {
    expect(timesText(92, 105)).toBe("Best 1:32. Target 1:45");
    expect(timesText(undefined, 105)).toBe("Target 1:45");
    expect(timesText(92, undefined)).toBe("Best 1:32");
    expect(timesText(undefined, undefined)).toBeUndefined();
  });

  it("writes the mission time as minutes and seconds", () => {
    expect(clockText(272)).toBe("4:32");
    expect(clockText(59.6)).toBe("1:00");
    expect(clockText(5)).toBe("0:05");
  });
});
