import { describe, expect, it } from "vitest";
import { nextIndex, stepValue } from "./sheetNav.ts";

describe("stepValue", () => {
  it("moves one step and stays on the step grid", () => {
    expect(stepValue(0.7, 0, 1, 0.05, 1)).toBe(0.75);
    expect(stepValue(0.1, 0, 1, 0.1, 1)).toBe(0.2);
    expect(stepValue(1.0, 0.2, 3, 0.1, -1)).toBe(0.9);
  });

  it("stops at the limits", () => {
    expect(stepValue(1, 0, 1, 0.05, 1)).toBe(1);
    expect(stepValue(0, 0, 1, 0.05, -1)).toBe(0);
    expect(stepValue(2.95, 0.2, 3, 0.1, 1)).toBe(3);
  });
});

describe("nextIndex", () => {
  it("wraps at both ends", () => {
    expect(nextIndex(2, 3, 1)).toBe(0);
    expect(nextIndex(0, 3, -1)).toBe(2);
    expect(nextIndex(1, 3, 1)).toBe(2);
  });

  it("starts at an end when nothing is chosen", () => {
    expect(nextIndex(-1, 4, 1)).toBe(0);
    expect(nextIndex(-1, 4, -1)).toBe(3);
    expect(nextIndex(-1, 0, 1)).toBe(-1);
  });
});
