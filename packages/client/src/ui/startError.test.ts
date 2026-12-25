import { describe, expect, it } from "vitest";
import { startErrorText } from "./startError.ts";

describe("startErrorText", () => {
  it("gives the graphics advice only when WebGL is missing", () => {
    expect(startErrorText(new Error("x"), "Exhausted GL driver options")).toContain("cannot start 3D graphics");
    expect(startErrorText(new Error("x"), undefined)).not.toContain("3D graphics");
  });

  it("shows the real error when WebGL works", () => {
    const text = startErrorText(new TypeError("quality.levelLights is undefined"), undefined);
    expect(text).toContain("TypeError: quality.levelLights is undefined");
  });

  it("shows the real error and the reason of the browser when WebGL is missing", () => {
    const text = startErrorText(new Error("Error creating WebGL context."), "Exhausted GL driver options");
    expect(text).toContain("Error: Error creating WebGL context.");
    expect(text).toContain("WebGL 2: Exhausted GL driver options");
  });
});
