import { ShaderChunk } from "three";
import { describe, expect, it } from "vitest";
import { lampsInReach } from "./lampReach.ts";

describe("lamps in reach", () => {
  it("puts the whole step of a lamp, and only that, behind the range test", () => {
    const chunk = ShaderChunk.lights_fragment_begin;
    const loop = chunk.slice(chunk.indexOf("#pragma unroll_loop_start"), chunk.indexOf("#pragma unroll_loop_end"));
    expect(loop.match(/lampRange \* lampRange/g)).toHaveLength(1);
    expect(loop.indexOf("lampRange * lampRange")).toBeLessThan(loop.indexOf("getPointLightInfo"));
    expect(loop.split("{").length).toBe(loop.split("}").length);
    expect(chunk.match(/lampRange \* lampRange/g)).toHaveLength(1);
  });

  it("reports a changed shader", () => {
    expect(() => lampsInReach("void main() {}")).toThrow(/lampReach/);
  });
});
