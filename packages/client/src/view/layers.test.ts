import { BufferAttribute, BufferGeometry, Group, Mesh, MeshLambertMaterial, Scene } from "three";
import { describe, expect, it } from "vitest";
import { findLayers, LIFT_ATTRIBUTE, liftLayers } from "./layers.ts";

/** A square that faces up (+y), from x0, z0 to x1, z1 at height y. Two triangles. */
function square(x0: number, z0: number, x1: number, z1: number, y: number, down = false): number[] {
  const corners = [[x0, y, z0], [x0, y, z1], [x1, y, z1], [x1, y, z0]];
  const order = down ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3];
  return order.flatMap((i) => corners[i]!);
}
function layersOf(...squares: number[][]): number[] {
  const positions = squares.flat();
  const triangles = Uint32Array.from({ length: positions.length / 3 }, (_, i) => i);
  return [...findLayers(positions, triangles)];
}

describe("findLayers", () => {
  it("puts a carpet on a floor and a bar on the carpet", () => {
    const layers = layersOf(square(0, 0, 4, 4, 0), square(1, 1, 3, 3, 0.015), square(1.5, 1.5, 1.6, 2.5, 0.025));
    expect(layers).toEqual([0, 0, 1, 1, 2, 2]);
  });
  it("ignores faces that point away from each other and faces too far in front", () => {
    // The bottom of a box on the floor plane, and a shelf 5 cm above the floor.
    expect(layersOf(square(0, 0, 4, 4, 0), square(1, 1, 3, 3, 0, true), square(1, 1, 3, 3, 0.05))).toEqual([0, 0, 0, 0, 0, 0]);
  });
  it("lifts the smaller face of two faces in one plane", () => {
    expect(layersOf(square(0, 0, 4, 4, 0), square(1, 1, 2, 2, 0))).toEqual([0, 0, 1, 1]);
  });
  it("does not lift a face that only touches the edge of the next face", () => {
    expect(layersOf(square(0, 0, 2, 2, 0), square(2, 0, 4, 2, 0.01))).toEqual([0, 0, 0, 0]);
  });
});

describe("liftLayers", () => {
  it("gives lifted triangles their own vertices and keeps the material groups", () => {
    const positions = [...square(0, 0, 4, 4, 0), ...square(1, 1, 3, 3, 0.015)];
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
    geometry.setAttribute("uv", new BufferAttribute(new Float32Array(positions.length / 3 * 2).map((_, i) => i), 2));
    // The carpet shares two vertices with nothing, but the index makes triangle 2 reuse vertex 0 of the floor.
    geometry.setIndex([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    geometry.addGroup(0, 6, 0);
    geometry.addGroup(6, 6, 1);
    const mesh = new Mesh(geometry, [new MeshLambertMaterial(), new MeshLambertMaterial()]);
    const scene = new Scene();
    scene.add(new Group().add(mesh));
    const result = liftLayers(scene);
    expect(result).toEqual({ lifted: 2, meshes: 1 });
    const lift = mesh.geometry.getAttribute(LIFT_ATTRIBUTE);
    const index = [...mesh.geometry.getIndex()!.array];
    expect(index.slice(0, 6)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(index.slice(6).every((v) => v >= 12)).toBe(true);
    expect(index.slice(6).map((v) => lift.getX(v))).toEqual([1, 1, 1, 1, 1, 1]);
    expect(index.slice(0, 6).map((v) => lift.getX(v))).toEqual([0, 0, 0, 0, 0, 0]);
    // The copies keep their attributes.
    expect(mesh.geometry.getAttribute("uv").getX(index[6]!)).toBe(12);
    expect(mesh.geometry.getAttribute("position").getY(index[6]!)).toBeCloseTo(0.015);
    expect(mesh.geometry.groups).toEqual([{ start: 0, count: 6, materialIndex: 0 }, { start: 6, count: 6, materialIndex: 1 }]);
  });
});
