import { MeshoptEncoder } from "meshoptimizer";
import { hasOneInnerBuffer, readGlb, rebuildBin, writeGlb } from "./glb.ts";
import type { Accessor } from "./glb.ts";

export interface GeometrySettings {
  /**
   * The grid for each kind of vertex data, as steps per unit (a power of 2). The values stay 32-bit floats, so
   * the game reads them as before. A value on a grid has zeros in its low bits, and those compress well.
   * 0 keeps the values as they are.
   */
  readonly steps: { readonly position: number; readonly normal: number; readonly uv: number; readonly color: number };
  /** The effort of the vertex compression, 0 to 3. */
  readonly level: number;
}

/** glTF extension: the data of a buffer view is compressed with the meshopt codecs, version 1. */
const MESHOPT = "KHR_meshopt_compression";
const FLOAT = 5126;
const UNSIGNED_SHORT = 5123;
const UNSIGNED_INT = 5125;
const TRIANGLES = 4;
const COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 } as const;
const BYTES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
/** The codec takes vertex elements of at most this size. */
const MAX_STRIDE = 256;

const elementSize = (accessor: Accessor) => COMPONENTS[accessor.type] * BYTES[accessor.componentType]!;

function gridOf(semantic: string, steps: GeometrySettings["steps"]): number {
  if (semantic === "POSITION") return steps.position;
  if (semantic === "NORMAL" || semantic === "TANGENT") return steps.normal;
  if (semantic.startsWith("TEXCOORD_")) return steps.uv;
  if (semantic.startsWith("COLOR_")) return steps.color;
  return 0;
}

/**
 * Gives a copy of a GLB file with its vertex and index data compressed (glTF extension KHR_meshopt_compression).
 * The loader of the game decodes it (view/models.ts). The scene, the names and the data types do not change.
 */
export async function withCompressedGeometry(glb: Buffer, settings: GeometrySettings, name: string): Promise<Buffer> {
  const { gltf, bin } = readGlb(glb, name);
  const views = gltf.bufferViews ?? [];
  const accessors = gltf.accessors ?? [];
  if (accessors.length === 0 || bin.length === 0) return glb;
  if (!hasOneInnerBuffer(gltf)) throw new Error(`"${name}": the build expects one buffer inside the file.`);
  if (gltf.extensionsUsed?.some((extension) => extension.endsWith("meshopt_compression"))) return glb;
  await MeshoptEncoder.ready;

  // How each accessor is used: as vertex data (with its kind), or as the indices of triangles.
  const vertexUse = new Map<number, string>();
  const indexUse = new Set<number>();
  const otherIndexUse = new Set<number>();
  for (const mesh of gltf.meshes ?? []) {
    for (const primitive of mesh.primitives) {
      for (const [semantic, accessor] of Object.entries(primitive.attributes)) vertexUse.set(accessor, semantic);
      for (const target of primitive.targets ?? []) for (const [semantic, accessor] of Object.entries(target)) vertexUse.set(accessor, semantic);
      if (primitive.indices !== undefined) ((primitive.mode ?? TRIANGLES) === TRIANGLES ? indexUse : otherIndexUse).add(primitive.indices);
    }
  }

  // A view is compressed only when it holds the data of accessors of one use and one layout, and nothing else.
  const users = new Map<number, number[]>();
  for (const [index, accessor] of accessors.entries()) {
    if (accessor.bufferView === undefined) continue;
    users.set(accessor.bufferView, [...(users.get(accessor.bufferView) ?? []), index]);
  }
  const imageViews = new Set((gltf.images ?? []).map((image) => image.bufferView));

  const data = Buffer.from(bin);
  const replaced = new Map<number, Uint8Array>();
  const packed = new Map<number, { byteStride: number; count: number; mode: "ATTRIBUTES" | "TRIANGLES" }>();
  for (const [viewIndex, view] of views.entries()) {
    const used = users.get(viewIndex);
    if (!used || view.buffer !== 0 || imageViews.has(viewIndex) || view.extensions?.[MESHOPT]) continue;
    const first = accessors[used[0]!]!;
    const plain = used.every((index) => {
      const accessor = accessors[index]!;
      return (accessor.byteOffset ?? 0) === 0 && accessor.sparse === undefined && accessor.count === first.count && elementSize(accessor) === elementSize(first);
    });
    if (!plain) continue;
    const size = elementSize(first);
    const start = view.byteOffset ?? 0;
    if (view.byteLength !== size * first.count || (view.byteStride ?? size) !== size) continue;

    if (used.every((index) => vertexUse.has(index))) {
      if (size % 4 !== 0 || size > MAX_STRIDE) continue;
      const semantic = vertexUse.get(used[0]!)!;
      const grid = first.componentType === FLOAT && used.every((index) => vertexUse.get(index) === semantic) ? gridOf(semantic, settings.steps) : 0;
      if (grid > 0) {
        const values = new Float32Array(data.buffer, data.byteOffset + start, view.byteLength / 4);
        for (let i = 0; i < values.length; i += 1) values[i] = Math.round(values[i]! * grid) / grid;
        // The loader takes the bounds of a mesh from the limits of its positions.
        for (const index of used) {
          const accessor = accessors[index]!;
          if (!accessor.min || !accessor.max) continue;
          const width = COMPONENTS[accessor.type];
          accessor.min = accessor.min.map((_, c) => values.reduce((low, value, i) => (i % width === c ? Math.min(low, value) : low), Infinity));
          accessor.max = accessor.max.map((_, c) => values.reduce((high, value, i) => (i % width === c ? Math.max(high, value) : high), -Infinity));
        }
      }
      const source = data.subarray(start, start + view.byteLength);
      replaced.set(viewIndex, MeshoptEncoder.encodeVertexBufferLevel(source, first.count, size, settings.level, 1));
      packed.set(viewIndex, { byteStride: size, count: first.count, mode: "ATTRIBUTES" });
    } else if (used.every((index) => indexUse.has(index) && !otherIndexUse.has(index) && !vertexUse.has(index))) {
      if ((first.componentType !== UNSIGNED_SHORT && first.componentType !== UNSIGNED_INT) || first.count % 3 !== 0) continue;
      const source = data.subarray(start, start + view.byteLength);
      replaced.set(viewIndex, MeshoptEncoder.encodeGltfBuffer(source, first.count, size, "TRIANGLES", 1));
      packed.set(viewIndex, { byteStride: size, count: first.count, mode: "TRIANGLES" });
    }
  }
  if (packed.size === 0) return glb;

  // The plain data of a compressed view has no place in the file. Its view points into a second buffer that has
  // no data (the "fallback" buffer of the extension). Only a loader without the decoder would ask for it.
  const fallback = gltf.buffers!.length;
  let fallbackLength = 0;
  const newBin = rebuildBin(gltf, data, replaced, (view, index, byteOffset, byteLength) => {
    const pack = packed.get(index);
    if (!pack) {
      view.byteOffset = byteOffset;
      view.byteLength = byteLength;
      return;
    }
    view.extensions = { ...view.extensions, [MESHOPT]: { buffer: 0, byteOffset, byteLength, byteStride: pack.byteStride, count: pack.count, mode: pack.mode } };
    view.buffer = fallback;
    view.byteOffset = fallbackLength;
    view.byteLength = pack.byteStride * pack.count;
    fallbackLength += view.byteLength + ((4 - (view.byteLength % 4)) % 4);
  });
  gltf.buffers!.push({ byteLength: fallbackLength, extensions: { [MESHOPT]: { fallback: true } } });
  gltf.extensionsUsed = [...new Set([...(gltf.extensionsUsed ?? []), MESHOPT])];
  gltf.extensionsRequired = [...new Set([...(gltf.extensionsRequired ?? []), MESHOPT])];
  return writeGlb(gltf, newBin);
}
