import { BufferAttribute, BufferGeometry, Group, Mesh, MeshBasicMaterial, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { closeTJunctions, findTJunctions } from "./tJunctions.ts";

/** A flat quad in the x-y plane from (x0, y0) to (x1, y1), with uv 0 to 1. */
function quad(x0: number, y0: number, x1: number, y1: number): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array([x0, y0, 0, x1, y0, 0, x1, y1, 0, x0, y1, 0]), 3));
  geometry.setAttribute("uv", new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
  geometry.setAttribute("normal", new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  return geometry;
}

/** A wall of 2 m with two pieces of 1 m above it: their corner at x = 1 touches the top edge of the wall. */
function wall(): { scene: Group; big: Mesh } {
  const scene = new Group();
  const material = new MeshBasicMaterial();
  const big = new Mesh(quad(0, 0, 2, 1), material);
  scene.add(big, new Mesh(quad(0, 1, 1, 2), material), new Mesh(quad(1, 1, 2, 2), material));
  return { scene, big };
}

/** All positions and triangles of a scene in world space. */
function flatten(scene: Group): { positions: number[]; triangles: number[]; area: number } {
  const positions: number[] = [];
  const triangles: number[] = [];
  let area = 0;
  scene.updateMatrixWorld(true);
  scene.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const base = positions.length / 3;
    const position = object.geometry.getAttribute("position");
    for (let v = 0; v < position.count; v += 1) positions.push(...new Vector3().fromBufferAttribute(position, v).applyMatrix4(object.matrixWorld).toArray());
    const index = object.geometry.getIndex()!.array;
    for (let i = 0; i < index.length; i += 3) {
      triangles.push(base + index[i]!, base + index[i + 1]!, base + index[i + 2]!);
      const [a, b, c] = [0, 1, 2].map((k) => new Vector3().fromArray(positions, (base + index[i + k]!) * 3));
      area += b!.clone().sub(a!).cross(c!.clone().sub(a!)).length() / 2;
    }
  });
  return { positions, triangles, area };
}

describe("findTJunctions", () => {
  it("finds a corner inside an edge, not at its ends", () => {
    const { positions, triangles } = flatten(wall().scene);
    const found = findTJunctions(positions, triangles);
    expect(found.length).toBe(1);
    expect(found[0]!.t).toBeCloseTo(0.5, 6);
    expect(positions.slice(found[0]!.vertex * 3, found[0]!.vertex * 3 + 3)).toEqual([1, 1, 0]);
  });
  it("ignores a corner 2 mm away from the edge", () => {
    const scene = new Group();
    scene.add(new Mesh(quad(0, 0, 2, 1)), new Mesh(quad(0, 1.002, 1, 2)));
    const { positions, triangles } = flatten(scene);
    expect(findTJunctions(positions, triangles)).toEqual([]);
  });
});

describe("closeTJunctions", () => {
  it("gives the edge a corner at the touching point and keeps the surface", () => {
    const { scene, big } = wall();
    const before = flatten(scene).area;
    const result = closeTJunctions(scene);
    expect(result).toMatchObject({ junctions: 1, meshes: 1 });
    const after = flatten(scene);
    expect(after.area).toBeCloseTo(before, 6);
    expect(findTJunctions(after.positions, after.triangles)).toEqual([]);
    // The new corner has the uv of its place on the wall.
    const position = big.geometry.getAttribute("position");
    const uv = big.geometry.getAttribute("uv");
    const corner = [...Array(position.count).keys()].find((v) => position.getX(v) === 1 && position.getY(v) === 1)!;
    expect(corner).toBeDefined();
    expect([uv.getX(corner), uv.getY(corner)]).toEqual([0.5, 1]);
  });
  it("copies a geometry that another mesh uses too, and keeps the groups", () => {
    const { scene, big } = wall();
    const shared = big.geometry;
    shared.addGroup(0, 3, 0);
    shared.addGroup(3, 3, 0);
    const twin = new Mesh(shared, big.material);
    twin.position.set(0, 0, -5);
    scene.add(twin);
    closeTJunctions(scene);
    expect(big.geometry).not.toBe(shared);
    expect(twin.geometry).toBe(shared);
    expect(shared.getIndex()!.count).toBe(6);
    const groups = big.geometry.groups;
    expect(groups[0]!.start).toBe(0);
    expect(groups[1]!.start).toBe(groups[0]!.count);
    expect(groups[0]!.count + groups[1]!.count).toBe(big.geometry.getIndex()!.count);
  });
  it("leaves clear materials alone", () => {
    const scene = new Group();
    scene.add(new Mesh(quad(0, 0, 2, 1), new MeshBasicMaterial({ transparent: true })), new Mesh(quad(0, 1, 1, 2)));
    expect(closeTJunctions(scene).junctions).toBe(0);
  });
});
