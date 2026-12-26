import { PerspectiveCamera, PointLight } from "three";
import { describe, expect, it } from "vitest";
import { LightPool } from "./lightPool.ts";

const lamp = (x: number, z: number, range = 5, intensity = 10) => {
  const light = new PointLight("#ffcc88", intensity, range);
  light.position.set(x, 2, z);
  return light;
};
/** At the origin, looks north (-z). */
const camera = new PerspectiveCamera(70, 16 / 9, 0.05, 200);
const shining = (pool: LightPool) => (pool.group.children as PointLight[]).filter((light) => light.intensity > 0);

describe("light pool", () => {
  it("keeps the number of scene lights fixed and hides the lamps of the level", () => {
    const pool = new LightPool(4, 3);
    const lamps = Array.from({ length: 9 }, (_, i) => lamp(0, -3 * i));
    lamps.forEach((light) => pool.add(light));
    expect(pool.group.children).toHaveLength(4);
    expect(lamps.every((light) => !light.visible)).toBe(true);
    pool.update(camera);
    expect(pool.group.children).toHaveLength(4);
    expect(pool.wanted).toBe(9);
  });

  it("has no more lights than a small level has lamps", () => {
    const pool = new LightPool(16, 3);
    pool.add(lamp(0, -4));
    expect(pool.group.children).toHaveLength(1);
  });

  it("leaves out a lamp whose light cannot reach the picture, and keeps one behind the player that can", () => {
    const pool = new LightPool(4, 3);
    const behind = lamp(0, 3, 5);
    [behind, lamp(0, 30, 5), lamp(0, -10, 5)].forEach((light) => pool.add(light));
    pool.update(camera);
    expect(shining(pool).map((light) => light.position.z).sort((a, b) => a - b)).toEqual([-10, 3]);
  });

  it("follows the flicker of a lamp at full strength while all lamps have a place", () => {
    const pool = new LightPool(4, 3);
    const source = lamp(0, -4);
    pool.add(source);
    source.intensity = 7;
    pool.update(camera);
    expect(shining(pool)[0]!.intensity).toBe(7);
  });

  it("fades the last lamp, so none appears or goes out at once", () => {
    const pool = new LightPool(1, 2);
    const near = lamp(0, -10, 5);
    const next = lamp(0, -10.02, 5);
    pool.add(near);
    pool.add(next);
    pool.update(camera);
    expect(shining(pool)[0]!.intensity).toBeLessThan(0.2);
    next.position.z = -30;
    pool.update(camera);
    expect(shining(pool)[0]!.intensity).toBe(10);
  });

  it("keeps the nearest lamps at full strength when the player stands in the light of more lamps than it has places", () => {
    const pool = new LightPool(2, 1.5);
    [lamp(0, -1, 10), lamp(0, -3, 10), lamp(0, -6, 10), lamp(0, -7, 10)].forEach((light) => pool.add(light));
    pool.update(camera);
    expect(shining(pool).map(({ position, intensity }) => [position.z, intensity])).toEqual([[-1, 10], [-3, 10]]);
  });

  it("is empty after a level change", () => {
    const pool = new LightPool(4, 3);
    pool.add(lamp(0, -4));
    pool.clear();
    expect(pool.group.children).toHaveLength(0);
  });
});

it("a new size removes and adds slots, never more than the lamps", () => {
  const pool = new LightPool(4, 4);
  for (let i = 0; i < 6; i += 1) pool.add(new PointLight("#ffffff", 1, 5));
  expect(pool.group.children.length).toBe(4);
  pool.resize(2);
  expect(pool.group.children.length).toBe(2);
  pool.resize(12);
  expect(pool.group.children.length).toBe(6);
});
