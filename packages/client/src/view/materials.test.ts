import { BackSide, DoubleSide, FrontSide, MeshBasicMaterial, MeshLambertMaterial } from "three";
import { describe, expect, it, vi } from "vitest";
import { addVertexSnap, createMaterial, fillSeamsInRetro, liftInRetro, retroWorkPending, setRetro, whenRetro, withoutSnap } from "./materials.ts";

// The module keeps the retro state. Each test starts in normal mode.
describe("retro mode switch", () => {
  it("runs retro work after the first switch, one piece per task, one time, and only for a level that still shows", async () => {
    vi.useFakeTimers();
    setRetro(false, 640, 360);
    const runs: string[] = [];
    let finish = () => {};
    whenRetro(() => void runs.push("shown"), () => true);
    whenRetro(() => void runs.push("removed"), () => false);
    // A piece with a promise holds the queue until the promise ends (the worker of view/retroGeometry.ts).
    whenRetro(() => new Promise<void>((resolve) => (finish = () => {
      runs.push("async");
      resolve();
    })), () => true);
    whenRetro(() => void runs.push("last"), () => true);
    expect(runs).toEqual([]);
    setRetro(true, 640, 360);
    expect([runs, retroWorkPending()]).toEqual([[], 4]);
    vi.advanceTimersToNextTimer();
    expect(runs).toEqual(["shown"]);
    await vi.runAllTimersAsync();
    expect([runs, retroWorkPending()]).toEqual([["shown"], 2]);
    finish();
    await vi.runAllTimersAsync();
    expect([runs, retroWorkPending()]).toEqual([["shown", "async", "last"], 0]);
    // A second switch does not run the work again. In retro mode, new work runs soon.
    setRetro(false, 640, 360);
    setRetro(true, 640, 360);
    whenRetro(() => void runs.push("now"), () => true);
    await vi.runAllTimersAsync();
    expect(runs).toEqual(["shown", "async", "last", "now"]);
    vi.useRealTimers();
  });
  it("gives decals a depth bias in retro mode only", () => {
    setRetro(false, 640, 360);
    const decal = new MeshBasicMaterial({ transparent: true, depthWrite: false });
    liftInRetro(decal);
    expect(decal.polygonOffset).toBe(false);
    setRetro(true, 640, 360);
    expect(decal.polygonOffset).toBe(true);
    expect(decal.polygonOffsetFactor).toBeLessThanOrEqual(-4);
    setRetro(false, 640, 360);
    expect([decal.polygonOffset, decal.polygonOffsetFactor, decal.polygonOffsetUnits]).toEqual([false, 0, 0]);
  });
  it("draws back sides of solid level surfaces in retro mode, with the old shadow side", () => {
    setRetro(false, 640, 360);
    const wall = createMaterial({ color: "#808080" });
    const glass = createMaterial({ color: "#808080", transparent: true });
    const leaves = new MeshLambertMaterial({ alphaTest: 0.5 });
    for (const material of [wall, glass, leaves]) fillSeamsInRetro(material);
    expect(wall.shadowSide).toBe(BackSide);
    setRetro(true, 640, 360);
    expect([wall.side, glass.side, leaves.side]).toEqual([DoubleSide, FrontSide, FrontSide]);
    expect(wall.defines).toHaveProperty("RETRO_DEPTH");
    setRetro(false, 640, 360);
    expect(wall.side).toBe(FrontSide);
    expect(wall.defines).not.toHaveProperty("RETRO_DEPTH");
    // A material that comes in retro mode changes at once.
    setRetro(true, 640, 360);
    const late = createMaterial({ color: "#808080" });
    fillSeamsInRetro(late);
    expect(late.side).toBe(DoubleSide);
    expect(late.defines).toHaveProperty("RETRO_DEPTH");
    setRetro(false, 640, 360);
  });
  it("puts back sides behind and layers in front with the retro depth", () => {
    const material = createMaterial({ color: "#808080" });
    const shader = {
      uniforms: {},
      vertexShader: "void main() {\n#include <project_vertex>\n}",
      fragmentShader: "void main() {\n#include <lights_fragment_begin>\n#include <dithering_fragment>\n}",
    } as unknown as Parameters<typeof addVertexSnap>[0];
    material.onBeforeCompile(shader as never, undefined as never);
    expect(shader.vertexShader).toContain("vRetroLift = retroLift;");
    const end = shader.fragmentShader.slice(shader.fragmentShader.indexOf("#include <dithering_fragment>"));
    expect(end).toContain("#ifdef RETRO_DEPTH");
    expect(end).toContain("gl_FragDepth = clamp(gl_FragCoord.z + (gl_FrontFacing ? -vRetroLift : 1.0) * retroStep, 0.0, 1.0);");
    // A step is 4 pixels of depth slope, at most 1 cm along the normal.
    expect(end).toContain("retroStep = min(4.0 * fwidth(gl_FragCoord.z), retroWindowPerView * retroViewPerMeter * 0.010)");
  });
});

describe("addVertexSnap", () => {
  it("moves only x and y on the screen", () => {
    // A snap that also changed z or w (2026-12-17) left dashed gaps along the edges where two faces meet.
    const shader = { uniforms: {}, vertexShader: "void main() {\n#include <project_vertex>\n}" } as unknown as Parameters<typeof addVertexSnap>[0];
    addVertexSnap(shader);
    const snap = shader.vertexShader.slice(shader.vertexShader.indexOf("#include <project_vertex>"));
    expect(snap).toContain("gl_Position.xy =");
    expect(snap).not.toMatch(/gl_Position(\.[zw]+)?\s*=[^=]/);
  });
});

describe("withoutSnap", () => {
  it("turns the vertex snap off while it draws and gives the game grid back after", () => {
    const shader = { uniforms: {}, vertexShader: "#include <project_vertex>" } as unknown as Parameters<typeof addVertexSnap>[0];
    addVertexSnap(shader);
    const grid = (shader.uniforms as { snapGrid: { value: { x: number; y: number } } }).snapGrid.value;
    setRetro(true, 640, 360);
    const game = { x: grid.x, y: grid.y };
    expect(game.x).toBeGreaterThan(0);
    let during = { x: -1, y: -1 };
    withoutSnap(() => (during = { x: grid.x, y: grid.y }));
    expect(during).toEqual({ x: 0, y: 0 });
    expect({ x: grid.x, y: grid.y }).toEqual(game);
    expect(() => withoutSnap(() => { throw new Error("draw failed"); })).toThrow("draw failed");
    expect({ x: grid.x, y: grid.y }).toEqual(game);
    setRetro(false, 640, 360);
  });
});
