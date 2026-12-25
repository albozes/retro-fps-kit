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

  it("is Auto for a new player", () => {
    expect(inputData.aimAssist.default).toBe("auto");
    expect(loadSettings().aimAssist).toBe("auto");
  });

  it("changes High, the default of version 2, to the new default", () => {
    store.set(KEY, JSON.stringify({ version: 2, aimAssist: "high", mouse: 1.4 }));
    const settings = loadSettings();
    expect(settings.aimAssist).toBe("auto");
    expect(settings.mouse).toBe(1.4);
  });

  it("keeps another level of an old save", () => {
    store.set(KEY, JSON.stringify({ aimAssist: "low" }));
    expect(loadSettings().aimAssist).toBe("low");
  });

  it("keeps High when the player chose it after the change", () => {
    const settings = loadSettings();
    settings.aimAssist = "high";
    saveSettings(settings);
    expect(loadSettings().aimAssist).toBe("high");
  });
});
