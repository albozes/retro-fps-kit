import { describe, expect, it } from "vitest";
import { LoadingGate } from "./loadingGate.ts";

describe("LoadingGate", () => {
  it("does not show when the level is ready", () => {
    const gate = new LoadingGate(1.6, 3);
    expect(gate.step(false, 0.016)).toBeUndefined();
    expect(gate.visible).toBe(false);
  });

  it("shows at once and stays for the minimum time", () => {
    const gate = new LoadingGate(1.6, 3);
    expect(gate.step(true, 0.016)).toBe("show");
    expect(gate.step(false, 1)).toBeUndefined();
    expect(gate.visible).toBe(true);
    expect(gate.step(false, 0.7)).toBe("hide");
    expect(gate.visible).toBe(false);
    expect(gate.long).toBe(false);
  });

  it("stays while the game needs it, also after the minimum time", () => {
    const gate = new LoadingGate(1.6, 3);
    gate.step(true, 0);
    gate.step(true, 1);
    gate.step(true, 1);
    expect(gate.step(true, 1)).toBe("long");
    for (let i = 0; i < 10; i += 1) expect(gate.step(true, 1)).toBeUndefined();
    expect(gate.step(false, 0.016)).toBe("hide");
  });

  it("says long only once, and only after the long time", () => {
    const gate = new LoadingGate(1.6, 3);
    gate.step(true, 0);
    expect(gate.step(true, 2.9)).toBeUndefined();
    expect(gate.long).toBe(false);
    expect(gate.step(true, 0.2)).toBe("long");
    expect(gate.long).toBe(true);
    expect(gate.step(true, 5)).toBeUndefined();
  });

  it("a new showing starts short again", () => {
    const gate = new LoadingGate(1.6, 3);
    gate.step(true, 0);
    gate.step(true, 4);
    gate.step(false, 0);
    expect(gate.step(true, 0)).toBe("show");
    expect(gate.long).toBe(false);
  });
});
