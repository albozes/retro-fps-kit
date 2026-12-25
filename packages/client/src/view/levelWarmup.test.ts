import { describe, expect, it } from "vitest";
import { loadProgress, loadsEnded, nextShow } from "./levelWarmup.ts";

const sky = { loaded: 2, images: 2, failed: 0 };

describe("loadsEnded", () => {
  it("waits for each part, each sky image and each model load", () => {
    expect(loadsEnded({ parts: [{ state: "ready" }], sky, inFlight: 0 })).toBe(true);
    expect(loadsEnded({ parts: [{ state: "ready" }, { state: "loading" }], sky, inFlight: 0 })).toBe(false);
    expect(loadsEnded({ parts: [], sky: { loaded: 1, images: 2, failed: 0 }, inFlight: 0 })).toBe(false);
    expect(loadsEnded({ parts: [], sky, inFlight: 1 })).toBe(false);
  });

  it("does not wait for ever for a part or an image that failed", () => {
    expect(loadsEnded({ parts: [{ state: "failed" }], sky: { loaded: 1, images: 2, failed: 1 }, inFlight: 0 })).toBe(true);
  });
});

describe("nextShow", () => {
  it("compiles in the background when the browser can", () => {
    expect(nextShow("loading", true, false, true)).toBe("compiling");
  });

  it("waits for the game screen when a compile freezes the page", () => {
    expect(nextShow("loading", true, false, false)).toBe("waiting");
    expect(nextShow("waiting", true, false, false)).toBe("waiting");
    expect(nextShow("waiting", true, true, false)).toBe("compiling");
  });

  it("keeps loading until all has loaded", () => {
    expect(nextShow("loading", false, true, true)).toBe("loading");
  });
});

describe("loadProgress", () => {
  const none = { started: 0, ended: 0 };

  it("fills the load share with the loads, and the rest when the level shows", () => {
    expect(loadProgress("loading", { parts: [{ state: "loading" }], sky: { loaded: 0, images: 2, failed: 0 } }, { started: 4, ended: 0 }, 0.8)).toBe(0);
    expect(loadProgress("loading", { parts: [{ state: "ready" }, { state: "loading" }], sky }, none, 0.8)).toBeCloseTo((0.8 * 2.5) / 3);
    expect(loadProgress("compiling", { parts: [{ state: "loading" }], sky }, none, 0.8)).toBe(0.8);
    expect(loadProgress("waiting", { parts: [], sky }, none, 0.8)).toBe(0.8);
    expect(loadProgress("shown", { parts: [], sky }, none, 0.8)).toBe(1);
  });

  it("counts a failed part or image as done", () => {
    expect(loadProgress("loading", { parts: [{ state: "failed" }], sky: { loaded: 1, images: 2, failed: 1 } }, { started: 2, ended: 2 }, 0.8)).toBeCloseTo(0.8);
  });
});
