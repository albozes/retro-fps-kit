import game from "@game/data/game.json" with { type: "json" };
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import inputData from "./data/input.json" with { type: "json" };
import { loadSettings, saveSettings } from "./settings.ts";

const KEY = `${game.storage}.settings.v1`;

describe("saved aim assist", () => {
  let store: Map<string, string>;
  beforeEach(() => {
    store = new Map();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("is High for a new player", () => {
    expect(inputData.aimAssist.default).toBe("high");
    expect(loadSettings().aimAssist).toBe("high");
  });

  it("changes Auto of an old save (no version) to the new default", () => {
    store.set(KEY, JSON.stringify({ aimAssist: "auto", mouse: 1.4 }));
    const settings = loadSettings();
    expect(settings.aimAssist).toBe("high");
    expect(settings.mouse).toBe(1.4);
  });

  it("keeps another level of an old save", () => {
    store.set(KEY, JSON.stringify({ aimAssist: "low" }));
    expect(loadSettings().aimAssist).toBe("low");
  });

  it("keeps Auto when the player chose it after the change", () => {
    const settings = loadSettings();
    settings.aimAssist = "auto";
    saveSettings(settings);
    expect(loadSettings().aimAssist).toBe("auto");
  });
});
