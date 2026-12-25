import { BoxGeometry, BufferGeometry, DoubleSide, Group, Mesh, MeshLambertMaterial, Object3D, PlaneGeometry, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { materialKey, mergeLevel, mergeParts, SHADOW_LAYER } from "./levelMerge.ts";

const SETTINGS = { chunkMeters: 16, shadowChunkMeters: 64 };

function mesh(name: string, material: MeshLambertMaterial, x = 0, geometry: BufferGeometry = new BoxGeometry()): Mesh {
  const object = new Mesh(geometry, material);
  object.name = name;
  object.position.x = x;
  object.castShadow = true;
  object.receiveShadow = true;
  return object;
}

const merged = (scene: Object3D) => scene.getObjectByName("level_merged")!.children as Mesh[];

describe("level merge", () => {
  it("merges static meshes of one material into one view mesh and one shadow-only mesh", () => {
    const stone = new MeshLambertMaterial({ name: "stone" });
    const scene = new Group();
    scene.add(mesh("wall_1", stone, 0), mesh("wall_2", stone, 3), mesh("wall_3", stone, 40));
    const result = mergeLevel(scene, SETTINGS);
    expect(result).toEqual({ merged: 3, kept: 0, viewChunks: 2, shadowChunks: 1 });
    const [near, far, caster] = merged(scene);
    expect(near!.material).toBe(stone);
    expect(near!.geometry.getAttribute("position").count).toBe(48);
    expect(far!.geometry.getAttribute("position").count).toBe(24);
    // Opaque meshes do not cast in the view. The shadow-only mesh casts, has positions only and is on its own layer.
    expect(near!.castShadow).toBe(false);
    expect(near!.receiveShadow).toBe(true);
    expect(caster!.castShadow).toBe(true);
    expect(Object.keys(caster!.geometry.attributes)).toEqual(["position"]);
    expect(caster!.geometry.index!.count).toBe(3 * 36);
    expect(caster!.layers.mask).toBe(1 << SHADOW_LAYER);
    expect(scene.getObjectByName("wall_1")).toBeUndefined();
    expect(near!.geometry.boundingBox!.max.x).toBeCloseTo(3.5);
  });

  it("merges equal copies of a material and keeps different ones apart", () => {
    const stone = new MeshLambertMaterial({ name: "stone", color: "#808080" });
    const copy = stone.clone();
    const red = stone.clone();
    red.color.set("#ff0000");
    expect(materialKey(copy)).toBe(materialKey(stone));
    expect(materialKey(red)).not.toBe(materialKey(stone));
    const scene = new Group();
    scene.add(mesh("a", stone), mesh("b", copy, 1), mesh("c", red, 2));
    expect(mergeLevel(scene, SETTINGS).viewChunks).toBe(2);
    expect(merged(scene)[0]!.material).toBe(stone);
  });

  it("keeps objects that code finds by name, clear materials and their children separate", () => {
    const stone = new MeshLambertMaterial({ name: "stone" });
    const glass = new MeshLambertMaterial({ name: "lantern_glass", transparent: true, opacity: 0.4 });
    const scene = new Group();
    const light = new Object3D();
    light.name = "LIGHT_brazier";
    light.add(mesh("brazier_bowl", stone));
    const shaft = mesh("shaft", stone);
    shaft.userData.fx = "lightshaft";
    scene.add(light, shaft, mesh("fx_lamp", stone), mesh("SWING_sign", stone), mesh("glass", glass), mesh("wall", stone));
    const result = mergeLevel(scene, SETTINGS);
    expect(result.merged).toBe(1);
    expect(result.kept).toBe(5);
    for (const name of ["brazier_bowl", "shaft", "fx_lamp", "SWING_sign", "glass"]) expect(scene.getObjectByName(name), name).toBeInstanceOf(Mesh);
    expect(scene.getObjectByName("brazier_bowl")!.castShadow).toBe(true);
  });

  it("lets alpha cutouts cast with their own texture and gives them no shadow-only mesh", () => {
    const leaves = new MeshLambertMaterial({ name: "canopy", alphaTest: 0.5, side: DoubleSide });
    const scene = new Group();
    scene.add(mesh("leaf_1", leaves), mesh("leaf_2", leaves, 1));
    expect(mergeLevel(scene, SETTINGS)).toMatchObject({ viewChunks: 1, shadowChunks: 0 });
    expect(merged(scene)[0]!.castShadow).toBe(true);
  });

  it("keeps the children of a merged mesh in their place", () => {
    const stone = new MeshLambertMaterial({ name: "stone" });
    const scene = new Group();
    const door = mesh("door", stone, 2);
    const child = new Object3D();
    child.name = "LIGHT_door";
    child.position.y = 1;
    door.add(child);
    scene.add(door);
    mergeLevel(scene, SETTINGS);
    scene.updateMatrixWorld(true);
    expect(scene.getObjectByName("door")).not.toBeInstanceOf(Mesh);
    expect(scene.getObjectByName("LIGHT_door")!.getWorldPosition(new Vector3()).toArray()).toEqual([2, 1, 0]);
  });

  it("turns the triangles of a mirrored mesh, so the front faces stay in front", () => {
    const plane = new PlaneGeometry(1, 1);
    const scale = new Object3D();
    scale.scale.set(-1, 1, 1);
    scale.updateMatrixWorld(true);
    const out = mergeParts([{ geometry: plane, matrix: scale.matrixWorld }]);
    const position = out.getAttribute("position");
    const index = out.index!;
    const [a, b, c] = [0, 1, 2].map((i) => new Vector3().fromBufferAttribute(position, index.getX(i)));
    const face = new Vector3().subVectors(b!, a!).cross(new Vector3().subVectors(c!, a!)).normalize();
    // The plane looks to +z. After the mirror on x, it must still look to +z, as the normal does.
    expect(face.z).toBeCloseTo(1);
    expect(out.getAttribute("normal").getZ(0)).toBeCloseTo(1);
  });
});
