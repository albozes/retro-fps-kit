import { BufferAttribute, BufferGeometry, Group, Matrix3, Matrix4, Mesh, MeshBasicMaterial, Object3D, Vector3 } from "three";
import type { Material, Side } from "three";
import look from "@game/data/view/look.json" with { type: "json" };

/**
 * Fewer draw calls for a level model. The level has thousands of small static meshes, and each one cost a draw call in the
 * view and one more in the sun shadow. This module merges them when the level loads:
 *
 * 1. View: static meshes with the same material and the same render state go into one mesh for each cell of a grid
 *    (`chunkMeters`), so frustum culling still works.
 * 2. Shadow: the opaque casters go into position-only meshes on `SHADOW_LAYER`. Only the sun shadow camera sees that layer.
 *    Casters with an alpha cutout (canopy leaves) need their texture in the shadow. Their view chunks keep casting.
 *
 * Objects that code finds by name, moves, animates or changes stay separate (see `keepSeparate`).
 */

/** The layer of the shadow-only meshes. The view camera does not see it. The sun shadow camera must enable it. */
// Not 1 or 2: in a headset, Three.js shows them to the left and the right eye.
export const SHADOW_LAYER = 3;

export interface MergeSettings {
  /** Meters. The side of a grid cell for the view chunks. */
  readonly chunkMeters: number;
  /** Meters. The side of a grid cell for the shadow-only meshes. */
  readonly shadowChunkMeters: number;
}

export interface MergeResult {
  /** Meshes that went into the merged meshes. */
  merged: number;
  /** Meshes that stay as they were. */
  kept: number;
  /** Merged view meshes and shadow-only meshes. */
  viewChunks: number;
  shadowChunks: number;
}

/**
 * Name prefixes of objects that code finds by name or moves. The game keeps them separate, with all their children.
 * A game adds its own in `levelMerge.keep` of look.json.
 */
const KEEP_PREFIXES = ["fx_", "FX_", "LIGHT_", "LAMP_", "WATER_", "DRESS_", "SPAWN_", "SWING_", "SKY_", ...(look.levelMerge.keep as readonly string[])];

/** Tells if code needs this object as it is: a name in `KEEP_PREFIXES`, an `fx` effect, or a light below it. */
function keptByName(object: Object3D): boolean {
  return KEEP_PREFIXES.some((prefix) => object.name.startsWith(prefix)) || object.userData.fx !== undefined;
}

/** Tells if the shadow of a material needs only the positions: no cutout, no displacement. */
export function opaqueCaster(material: Material): boolean {
  const m = material as Material & { alphaMap?: unknown; displacementMap?: unknown };
  return material.visible && material.alphaTest === 0 && !material.alphaToCoverage && !m.alphaMap && !m.displacementMap;
}

/** Tells if a mesh can go into a merged mesh. The caller checks the names of its parents. */
export function mergeable(mesh: Mesh): boolean {
  const { material, geometry } = mesh;
  if (!mesh.isMesh || (mesh as { isSkinnedMesh?: boolean }).isSkinnedMesh || (mesh as { isInstancedMesh?: boolean }).isInstancedMesh) return false;
  if (Array.isArray(material) || !mesh.visible || !material.visible) return false;
  // Clear materials (decals, glass, effects, water) draw in a sorted order. They stay separate.
  if (material.transparent || material.name.startsWith("fx_") || material.userData.water !== undefined) return false;
  if (mesh.renderOrder !== 0 || mesh.onBeforeRender !== Object3D.prototype.onBeforeRender) return false;
  if (mesh.customDepthMaterial || mesh.customDistanceMaterial) return false;
  if (Object.keys(geometry.morphAttributes).length > 0 || !geometry.getAttribute("position")) return false;
  const count = geometry.index ? geometry.index.count : geometry.getAttribute("position").count;
  return geometry.drawRange.start === 0 && geometry.drawRange.count >= count;
}

/** Material fields that change the picture. Texture and color values by content, the rest by value. */
const MATERIAL_FIELDS = [
  "type", "name", "side", "shadowSide", "transparent", "opacity", "alphaTest", "alphaToCoverage", "depthWrite", "depthTest",
  "colorWrite", "blending", "vertexColors", "visible", "flatShading", "fog", "toneMapped", "wireframe", "emissiveIntensity",
  "polygonOffset", "polygonOffsetFactor", "polygonOffsetUnits", "premultipliedAlpha", "dithering", "reflectivity", "refractionRatio",
  "combine", "aoMapIntensity", "lightMapIntensity", "bumpScale", "displacementScale", "displacementBias",
];

/**
 * A key that is the same for two materials that draw the same. The model loader gives each mesh its own copy of a material
 * (`models.ts`), so a level of 266 materials has thousands of material objects. Equal copies merge into one mesh.
 */
export function materialKey(material: Material): string {
  const record = material as unknown as Record<string, unknown>;
  const parts: unknown[] = MATERIAL_FIELDS.map((field) => record[field]);
  for (const [field, value] of Object.entries(record)) {
    if (value && typeof value === "object" && (value as { isTexture?: boolean }).isTexture) parts.push(field, (value as { uuid: string }).uuid);
    else if (value && typeof value === "object" && ((value as { isColor?: boolean }).isColor || (value as { isVector2?: boolean }).isVector2)) {
      parts.push(field, (value as { toArray(): number[] }).toArray());
    } else if (value && typeof value === "object" && field !== "userData" && !(field.startsWith("_"))) parts.push(field, "object");
  }
  parts.push(material.customProgramCacheKey(), JSON.stringify(material.userData));
  return JSON.stringify(parts);
}

/** The names and sizes of the vertex data of a geometry. Merged geometries must have the same. */
function attributeKey(geometry: BufferGeometry): string {
  return Object.keys(geometry.attributes)
    .sort()
    .map((name) => `${name}:${geometry.getAttribute(name).itemSize}`)
    .join(",");
}

interface Part {
  readonly geometry: BufferGeometry;
  /** Relative to the level scene. */
  readonly matrix: Matrix4;
}

/** The triangle corners of a geometry, with or without an index. */
function cornerCount(geometry: BufferGeometry): number {
  return geometry.index ? geometry.index.count : geometry.getAttribute("position").count;
}

/**
 * Merges geometries into one, in the space of the level. All vertex data becomes 32-bit float. `names` selects the vertex
 * data (all by default). A mirrored part (negative determinant) gets the other turn of its triangles, so its front faces
 * stay front faces.
 */
export function mergeParts(parts: readonly Part[], names?: readonly string[]): BufferGeometry {
  const first = parts[0];
  if (!first) throw new Error("mergeParts needs one part or more.");
  const keys = names ?? Object.keys(first.geometry.attributes);
  const vertices = parts.reduce((sum, part) => sum + part.geometry.getAttribute("position").count, 0);
  const corners = parts.reduce((sum, part) => sum + cornerCount(part.geometry), 0);
  const index = vertices > 65535 ? new Uint32Array(corners) : new Uint16Array(corners);
  const out = Object.fromEntries(keys.map((name) => [name, new Float32Array(vertices * first.geometry.getAttribute(name).itemSize)]));
  const normalMatrix = new Matrix3();
  const linear = new Matrix3();
  const v = new Vector3();
  let vertex = 0;
  let corner = 0;
  for (const { geometry, matrix } of parts) {
    const count = geometry.getAttribute("position").count;
    normalMatrix.getNormalMatrix(matrix);
    linear.setFromMatrix4(matrix);
    for (const name of keys) {
      const source = geometry.getAttribute(name);
      const target = out[name]!;
      const size = source.itemSize;
      for (let i = 0; i < count; i += 1) {
        const at = (vertex + i) * size;
        if (name === "position") {
          v.fromBufferAttribute(source, i).applyMatrix4(matrix);
          target[at] = v.x; target[at + 1] = v.y; target[at + 2] = v.z;
        } else if (name === "normal" || name === "tangent") {
          v.set(source.getX(i), source.getY(i), source.getZ(i)).applyMatrix3(name === "normal" ? normalMatrix : linear).normalize();
          target[at] = v.x; target[at + 1] = v.y; target[at + 2] = v.z;
          if (size === 4) target[at + 3] = source.getW(i);
        } else {
          for (let c = 0; c < size; c += 1) target[at + c] = source.getComponent(i, c);
        }
      }
    }
    const flip = matrix.determinant() < 0;
    const triangles = cornerCount(geometry);
    for (let i = 0; i < triangles; i += 3) {
      const a = geometry.index ? geometry.index.getX(i) : i;
      const b = geometry.index ? geometry.index.getX(i + 1) : i + 1;
      const c = geometry.index ? geometry.index.getX(i + 2) : i + 2;
      index[corner + i] = vertex + a;
      index[corner + i + 1] = vertex + (flip ? c : b);
      index[corner + i + 2] = vertex + (flip ? b : c);
    }
    vertex += count;
    corner += triangles;
  }
  const merged = new BufferGeometry();
  for (const name of keys) merged.setAttribute(name, new BufferAttribute(out[name]!, first.geometry.getAttribute(name).itemSize));
  merged.setIndex(new BufferAttribute(index, 1));
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

/** The grid cell of a mesh: the cell of the center of its bounds, in the level space. */
function cellKey(geometry: BufferGeometry, matrix: Matrix4, meters: number): string {
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const center = geometry.boundingBox!.getCenter(new Vector3()).applyMatrix4(matrix);
  return `${Math.floor(center.x / meters)},${Math.floor(center.y / meters)},${Math.floor(center.z / meters)}`;
}

/** The side that the shadow pass of three.js draws for a material (`WebGLShadowMap`, PCF shadows). */
interface ShadowSides {
  readonly side: Side;
  readonly shadowSide: Side | null;
}

/** A mesh that code does not use as it is gets an empty in its place, so its children stay where they are. */
function replaceWithEmpty(mesh: Mesh): void {
  const parent = mesh.parent;
  if (!parent) return;
  if (mesh.children.length === 0) return void parent.remove(mesh);
  const empty = new Object3D();
  empty.name = mesh.name;
  empty.userData = mesh.userData;
  empty.matrix.copy(mesh.matrix);
  empty.matrix.decompose(empty.position, empty.quaternion, empty.scale);
  empty.matrixAutoUpdate = mesh.matrixAutoUpdate;
  parent.children[parent.children.indexOf(mesh)] = empty;
  empty.parent = parent;
  for (const child of [...mesh.children]) empty.add(child);
  mesh.parent = null;
}

/**
 * Merges the static meshes of a prepared level scene (materials, shadows and render order are set). The merged meshes go into
 * one group in the scene. Geometry that no mesh uses after the merge is disposed.
 */
export function mergeLevel(scene: Object3D, settings: MergeSettings): MergeResult {
  if (!(settings.chunkMeters > 0) || !(settings.shadowChunkMeters > 0)) throw new Error("The level merge needs chunk sizes above 0 (levelMerge in look.json).");
  scene.updateMatrixWorld(true);
  const toScene = new Matrix4().copy(scene.matrixWorld).invert();
  const view = new Map<string, { material: Material; mesh: Mesh; parts: Part[] }>();
  const shadow = new Map<string, { sides: ShadowSides; parts: Part[] }>();
  const meshes: Mesh[] = [];
  /** The first material of each `materialKey`. The merged meshes use it. */
  const shared = new Map<string, Material>();
  let kept = 0;
  const visit = (object: Object3D, keep: boolean) => {
    const keepThis = keep || keptByName(object);
    if (object instanceof Mesh && object !== scene) {
      if (keepThis || !mergeable(object)) kept += 1;
      else meshes.push(object);
    }
    for (const child of object.children) visit(child, keepThis);
  };
  visit(scene, false);
  for (const mesh of meshes) {
    const own = mesh.material as Material;
    const materialId = materialKey(own);
    const material = shared.get(materialId) ?? own;
    shared.set(materialId, material);
    const matrix = new Matrix4().multiplyMatrices(toScene, mesh.matrixWorld);
    const part = { geometry: mesh.geometry, matrix };
    const opaque = opaqueCaster(material);
    const cast = mesh.castShadow && !opaque;
    const key = [material.uuid, cast, mesh.receiveShadow, mesh.layers.mask, mesh.frustumCulled, attributeKey(mesh.geometry), cellKey(mesh.geometry, matrix, settings.chunkMeters)].join("|");
    const group = view.get(key) ?? { material, mesh, parts: [] };
    group.parts.push(part);
    view.set(key, group);
    if (mesh.castShadow && opaque) {
      const sides = { side: material.side, shadowSide: material.shadowSide };
      const shadowKey = [sides.side, sides.shadowSide, mesh.layers.mask, cellKey(mesh.geometry, matrix, settings.shadowChunkMeters)].join("|");
      const caster = shadow.get(shadowKey) ?? { sides, parts: [] };
      caster.parts.push(part);
      shadow.set(shadowKey, caster);
    }
  }
  const merged = new Group();
  merged.name = "level_merged";
  for (const { material, mesh, parts } of view.values()) {
    const chunk = new Mesh(mergeParts(parts), material);
    chunk.name = `merged_${material.name}`;
    chunk.castShadow = mesh.castShadow && !opaqueCaster(material);
    chunk.receiveShadow = mesh.receiveShadow;
    chunk.layers.mask = mesh.layers.mask;
    chunk.frustumCulled = mesh.frustumCulled;
    merged.add(chunk);
  }
  const casterMaterials = new Map<string, MeshBasicMaterial>();
  for (const { sides, parts } of shadow.values()) {
    const materialKey = `${sides.side}|${sides.shadowSide}`;
    const material = casterMaterials.get(materialKey) ?? new MeshBasicMaterial({ name: "shadow_caster", side: sides.side, shadowSide: sides.shadowSide });
    casterMaterials.set(materialKey, material);
    const caster = new Mesh(mergeParts(parts, ["position"]), material);
    caster.name = "merged_shadow";
    caster.castShadow = true;
    caster.receiveShadow = false;
    caster.layers.set(SHADOW_LAYER);
    merged.add(caster);
  }
  scene.add(merged);
  const replaced = new Set(meshes.map((mesh) => mesh.geometry));
  const unused = new Set(meshes.map((mesh) => mesh.material as Material));
  for (const mesh of meshes) replaceWithEmpty(mesh);
  scene.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    replaced.delete(object.geometry);
    for (const material of [object.material].flat()) unused.delete(material);
  });
  for (const geometry of replaced) geometry.dispose();
  for (const material of unused) material.dispose();
  merged.updateMatrixWorld(true);
  return { merged: meshes.length, kept, viewChunks: view.size, shadowChunks: shadow.size };
}
