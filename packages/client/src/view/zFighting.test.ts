import { BoxGeometry, Mesh } from "three";
import { describe, expect, it } from "vitest";
import { findZFighting } from "./zFighting.ts";

const box = (x: number, height: number) => {
  const mesh = new Mesh(new BoxGeometry(2, height, 2).translate(x, height / 2, 0));
  mesh.name = `box ${x}`;
  return mesh;
};

describe("findZFighting", () => {
  it("finds two tops in one plane that overlap", () => {
    const found = findZFighting([box(0, 1), box(1, 1)]).filter(({ normal }) => normal[1] > 0.9);
    expect(found.reduce((sum, { area }) => sum + area, 0)).toBeCloseTo(2, 3);
  });
  it("permits boxes that only touch, and tops at different heights", () => {
    expect(findZFighting([box(0, 1), box(2, 1)])).toEqual([]);
    expect(findZFighting([box(0, 1), box(1, 1.1)]).filter(({ normal }) => normal[1] > 0.9)).toEqual([]);
  });
});
