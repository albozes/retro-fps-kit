import { BoxGeometry, BufferAttribute, Color, Group, GridHelper, Mesh } from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { BufferGeometry, MeshLambertMaterial } from "three";
import type { Level, LevelBox } from "@kit/sim";
import { greyWall as wallTexture } from "@game/data/files.ts";
import look from "@game/data/view/look.json" with { type: "json" };
import { createMaterial, fillSeamsInRetro, loadSurfaceTexture, whenRetro } from "./materials.ts";
import { loadModel } from "./models.ts";
import { fixRetroGeometry } from "./retroGeometry.ts";
import { CLOSE_SEAMS, inScene } from "./tJunctions.ts";

/** Gives each box side texture coordinates in meters, so a texture has the same size on all boxes. */
function useWorldScale(geometry: BoxGeometry, center: readonly number[], metersPerTile: number): void {
  const { position, normal, uv } = geometry.attributes;
  for (let i = 0; i < position!.count; i += 1) {
    const x = position!.getX(i) + center[0]!;
    const y = position!.getY(i) + center[1]!;
    const z = position!.getZ(i) + center[2]!;
    const [u, v] =
      Math.abs(normal!.getY(i)) > 0.5 ? [x, z] : Math.abs(normal!.getX(i)) > 0.5 ? [z, y] : [x, y];
    uv!.setXY(i, u / metersPerTile, v / metersPerTile);
  }
}

/** Puts a model on a box. The model is 1 m on each side, with the origin at the bottom center. */
function placeModel(group: Group, name: string, min: readonly number[], max: readonly number[], turn: number, onError: (message: string) => void): void {
  const holder = new Group();
  holder.position.set((min[0]! + max[0]!) / 2, min[1]!, (min[2]! + max[2]!) / 2);
  holder.scale.set(max[0]! - min[0]!, max[1]! - min[1]!, max[2]! - min[2]!);
  // A quarter turn gives variety. It keeps the size, because the boxes have a square base.
  holder.rotation.y = (turn % 2) * (Math.PI / 2);
  group.add(holder);
  loadModel(name).then(
    (model) => holder.add(model.scene.clone()),
    (error: unknown) => {
      console.error(error);
      onError(`The model "${name}" did not load. Reload the page.`);
    },
  );
}

/** Iron bars in the space of a box: two rails and a bar every 0.4 m along the longer side. */
export function barsOf(box: LevelBox): LevelBox[] {
  const { min, max } = box;
  const along = max[0] - min[0] >= max[2] - min[2] ? 0 : 2;
  const across = along === 0 ? 2 : 0;
  const middle = (min[across] + max[across]) / 2;
  const piece = (from: number, to: number, bottom: number, top: number, thick: number): LevelBox => {
    const low: [number, number, number] = [0, bottom, 0];
    const high: [number, number, number] = [0, top, 0];
    low[along] = from;
    high[along] = to;
    low[across] = middle - thick / 2;
    high[across] = middle + thick / 2;
    return { ...box, min: low, max: high };
  };
  const length = max[along] - min[along];
  const count = Math.max(1, Math.round(length / 0.4));
  const bars = Array.from({ length: count + 1 }, (_, i) => {
    const at = min[along] + 0.025 + ((length - 0.05) * i) / count;
    return piece(at - 0.025, at + 0.025, min[1], max[1], 0.05);
  });
  const rails = [min[1] + 0.25, max[1] - 0.35].map((y) => piece(min[along], max[along], y, y + 0.08, 0.07));
  return [...bars, ...rails];
}

/** The sides of a BoxGeometry in the order of its triangles. `covered` of a level box uses these names. */
const BOX_SIDES = ["e", "w", "t", "b", "s", "n"];

/** Moves the corners of a box geometry to an outline from above (north-west, north-east, south-east, south-west). */
function fitOutline(geometry: BoxGeometry, corners: NonNullable<LevelBox["corners"]>, bottom: number, top: number): void {
  const position = geometry.attributes.position as BufferAttribute;
  for (let i = 0; i < position.count; i += 1) {
    const east = position.getX(i) > 0;
    const south = position.getZ(i) > 0;
    const [x, z] = corners[south ? (east ? 2 : 3) : east ? 1 : 0]!;
    position.setXYZ(i, x, position.getY(i) > 0 ? top : bottom, z);
  }
  geometry.computeVertexNormals();
}

/**
 * The box data of the ride-level box material (rideBoxMaterial.ts), from the box geometry before it moves:
 * `boxInfo` = (seed of the box, height over the bottom, depth under the top, 0) on the sides, and `boxSide` = the
 * distances to the two vertical edges of the side. Tops and bottoms get far values (no edge wear).
 */
function addBoxInfo(geometry: BoxGeometry, min: readonly number[]): void {
  const { position, normal } = geometry.attributes;
  const { width, height, depth } = geometry.parameters;
  const seed = Math.abs(Math.sin(min[0]! * 12.9898 + min[1]! * 78.233 + min[2]! * 37.719) * 43758.5453) % 1;
  const info = new Float32Array(position!.count * 4);
  const side = new Float32Array(position!.count * 2);
  const FAR = 99;
  for (let i = 0; i < position!.count; i += 1) {
    const [x, y, z] = [position!.getX(i), position!.getY(i), position!.getZ(i)];
    const flat = Math.abs(normal!.getY(i)) > 0.5;
    const along = Math.abs(normal!.getX(i)) > 0.5 ? [z + depth / 2, depth / 2 - z] : [x + width / 2, width / 2 - x];
    info.set([seed, flat ? FAR : y + height / 2, flat ? FAR : height / 2 - y, 0], i * 4);
    side.set(flat ? [FAR, FAR] : along, i * 2);
  }
  geometry.setAttribute("boxInfo", new BufferAttribute(info, 4));
  geometry.setAttribute("boxSide", new BufferAttribute(side, 2));
}

/**
 * One mesh for each color: a grey map has more than 1,000 boxes, and a mesh for each box costs a draw call.
 * `boxInfo`: add the box data of the ride-level box material (addBoxInfo).
 */
export function coloredBoxes(boxes: readonly LevelBox[], boxInfo = false): Mesh[] {
  const groups = new Map<string, BufferGeometry[]>();
  for (const { color, min, max, covered, yaw, corners, drawTop } of boxes.flatMap((box) => (box.kind === "bars" ? barsOf(box) : [box]))) {
    if (!color) throw new Error("A box of a grey level has no color. Make the level file again with tools/levels/greybox.py.");
    const open = BOX_SIDES.map((_, i) => i).filter((i) => !covered?.includes(BOX_SIDES[i]!));
    if (open.length === 0) continue;
    const top = drawTop ?? max[1];
    const geometry = new BoxGeometry(max[0] - min[0], top - min[1], max[2] - min[2]);
    if (boxInfo) addBoxInfo(geometry, min);
    if (corners) fitOutline(geometry, corners, min[1], top);
    else {
      if (yaw) geometry.rotateY(yaw);
      geometry.translate((min[0] + max[0]) / 2, (min[1] + top) / 2, (min[2] + max[2]) / 2);
    }
    const index = [...geometry.index!.array];
    geometry.setIndex(open.flatMap((i) => index.slice(i * 6, i * 6 + 6)));
    groups.set(color, [...(groups.get(color) ?? []), geometry]);
  }
  return [...groups].map(([color, geometries]) => {
    const mesh = new Mesh(mergeGeometries(geometries), createMaterial({ color }));
    geometries.forEach((geometry) => geometry.dispose());
    mesh.receiveShadow = true;
    return mesh;
  });
}

/** Draws the collision boxes of a level. Only grey box levels use this view. */
export function createLevelView(level: Level, onError: (message: string) => void, floorGrid = true): Group {
  const group = new Group();
  // A grey level from `tools/levels/greybox.py`: plain colors, no textures.
  if (level.boxes[0]?.color) {
    const grey = coloredBoxes([...level.boxes, ...(level.decor ?? [])].filter((box) => !box.art));
    // The shadow map covers the finished area only. A grey hall with half of its floor in shadow looks broken.
    // The grey halls also glow a little in their own color: they have no lamps yet, and the night light is weak.
    // A level with lamps in its layout does not need this: its grey rooms have light and shadow.
    if (level.parts?.length && !level.lamps?.length) {
      for (const mesh of grey) {
        mesh.receiveShadow = false;
        const material = mesh.material as MeshLambertMaterial;
        material.emissive.copy(material.color);
        material.emissiveIntensity = look.unfinishedGlow;
      }
    }
    // Colored lamps hide the colors of the boxes. A little own glow keeps them apart, so a grey level is easy to read.
    else if (level.lamps?.length && !level.parts?.length) {
      for (const mesh of grey) {
        const material = mesh.material as MeshLambertMaterial;
        material.emissive.copy(material.color);
        material.emissiveIntensity = (look as { readonly greyGlow?: number }).greyGlow ?? 0.12;
      }
    }
    if (grey.length) group.add(...grey);
    // Boxes of different sizes meet in T-junctions. Retro mode opened gaps there.
    // Only the grey boxes: the finished parts of the level (added to this group later) split their own seams.
    if (CLOSE_SEAMS) {
      whenRetro(async () => {
        await fixRetroGeometry(group, grey);
      }, () => inScene(group));
    }
    if (CLOSE_SEAMS) for (const mesh of grey) fillSeamsInRetro(mesh.material as MeshLambertMaterial);
    return group;
  }
  const wall = wallTexture && loadSurfaceTexture(wallTexture, () => onError("The wall texture did not load. Reload the page."));
  let models = 0;
  for (const { kind, min, max } of level.boxes) {
    const model = look.levelModels[kind as keyof typeof look.levelModels];
    if (model) {
      placeModel(group, model, min, max, models, onError);
      models += 1;
      continue;
    }
    const color = look.levelColors[kind as keyof typeof look.levelColors];
    if (!color) throw new Error(`The level box kind "${kind}" has no color in look.json.`);
    const center = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2] as const;
    const geometry = new BoxGeometry(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
    useWorldScale(geometry, center, look.wallMetersPerTile);
    const mesh = new Mesh(geometry, createMaterial(kind === "wall" && wall ? { map: wall } : { color }));
    mesh.position.set(...center);
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  // Lines on the floor make the speed visible. A level with land has no flat grey floor, so it gets no lines.
  if (floorGrid) {
    const grid = new GridHelper(40, 20, new Color(look.gridColor), new Color(look.gridColor));
    grid.position.y = 0.01;
    group.add(grid);
  }
  return group;
}
