import { describe, expect, it } from "vitest";
import { buildNavGrid, getLevel } from "@kit/sim";
import { END_EAST, END_NORTH, END_SOUTH, END_WEST, floorArea } from "./floorArea.ts";

describe("floorArea", () => {
  it("gives the reachable floor of the whole level when the area covers it (the old floor plan of the mini-map)", () => {
    const level = getLevel("start");
    const [x, y, z] = level.spawns[0]!.position;
    const area = floorArea(level, { x, y, z }, 1000);
    // The old floor plan: the full walk grid, flooded from the spawns and the guard places.
    const nav = buildNavGrid(level);
    const starts = [...level.spawns, ...(level.enemies ?? [])].map(({ position: [px, py, pz] }) => nav.nodeAt(px, py + 0.1, pz));
    const seen = new Set(starts.filter((node) => node >= 0));
    for (const node of seen) for (const next of nav.links(node)) seen.add(next);
    expect(area.x.length).toBe(seen.size);
    const keys = (xs: ArrayLike<number>, ys: ArrayLike<number>, zs: ArrayLike<number>) =>
      new Set(Array.from(xs, (value, index) => `${Math.round(value * 4)},${Math.round(ys[index]! * 4)},${Math.round(zs[index]! * 4)}`));
    const old = [...seen].map((node) => nav.position(node));
    expect(keys(area.x, area.y, area.z)).toEqual(keys(old.map((p) => p.x), old.map((p) => p.y), old.map((p) => p.z)));
  });

  it("marks the sides where the floor ends", () => {
    const level = getLevel("start");
    const [x, y, z] = level.spawns[0]!.position;
    const area = floorArea(level, { x, y, z }, 20);
    const all = END_WEST | END_EAST | END_NORTH | END_SOUTH;
    // An open floor has cells with no end, and the border of the floor has cells with an end.
    expect(Array.from(area.ends).some((ends) => ends === 0)).toBe(true);
    expect(Array.from(area.ends).some((ends) => ends !== 0 && ends !== all)).toBe(true);
  });
});
