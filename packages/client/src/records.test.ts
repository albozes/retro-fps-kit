import game from "@game/data/game.json" with { type: "json" };
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { judgeRun, loadRecords, saveRecords, targetTime } from "./records.ts";

const KEY = `${game.storage}.records.v1`;

/** Slower than the target time of the mission on normal. */
const SLOW = targetTime("start", "normal")! + 15;

describe("best times", () => {
  let store: Map<string, string>;
  beforeEach(() => {
    store = new Map();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the fastest run of each difficulty", () => {
    const first = judgeRun({}, "start", "normal", SLOW);
    expect(first.run).toMatchObject({ best: SLOW, isRecord: true, targetBeaten: false });
    const slower = judgeRun(first.records, "start", "normal", SLOW + 10);
    expect(slower.run).toMatchObject({ best: SLOW, isRecord: false });
    const faster = judgeRun(slower.records, "start", "normal", 30);
    expect(faster.run).toMatchObject({ best: 30, isRecord: true, targetBeaten: true });
    expect(judgeRun(faster.records, "start", "easy", 200).records).toEqual({ start: { normal: 30, easy: 200 } });
  });

  it("survives a save and a load", () => {
    expect(loadRecords()).toEqual({});
    expect(saveRecords({ start: { normal: 98.4 } })).toBe(true);
    expect(loadRecords()).toEqual({ start: { normal: 98.4 } });
  });

  it("leaves out bad entries of a save", () => {
    store.set(KEY, JSON.stringify({ version: 1, best: { start: { normal: 90, hard: "x", easy: -1 }, other: 4 } }));
    expect(loadRecords()).toEqual({ start: { normal: 90 } });
    store.set(KEY, "{broken");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(loadRecords()).toEqual({});
  });
});
