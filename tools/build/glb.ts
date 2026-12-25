/** Reads and writes GLB files (binary glTF) for the asset step of the build. */

export interface View {
  buffer: number;
  byteOffset?: number;
  byteLength: number;
  byteStride?: number;
  target?: number;
  extensions?: Record<string, unknown>;
}
export interface Accessor {
  bufferView?: number;
  byteOffset?: number;
  componentType: number;
  normalized?: boolean;
  count: number;
  type: "SCALAR" | "VEC2" | "VEC3" | "VEC4" | "MAT2" | "MAT3" | "MAT4";
  min?: number[];
  max?: number[];
  sparse?: unknown;
}
export interface Primitive {
  attributes: Record<string, number>;
  indices?: number;
  mode?: number;
  targets?: Record<string, number>[];
}
export interface Gltf {
  extensionsUsed?: string[];
  extensionsRequired?: string[];
  buffers?: { byteLength: number; uri?: string; extensions?: Record<string, unknown> }[];
  bufferViews?: View[];
  accessors?: Accessor[];
  meshes?: { primitives: Primitive[] }[];
  images?: { bufferView?: number; mimeType?: string }[];
  textures?: { source?: number; extensions?: Record<string, { source: number }> }[];
  materials?: { normalTexture?: { index: number } }[];
}

export interface Glb {
  gltf: Gltf;
  /** The binary chunk. Empty when the file has none. */
  bin: Buffer;
}

const GLB_MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;
export const pad4 = (length: number) => (4 - (length % 4)) % 4;

export function readGlb(glb: Buffer, name: string): Glb {
  if (glb.readUInt32LE(0) !== GLB_MAGIC) throw new Error(`"${name}" is not a GLB file.`);
  const jsonLength = glb.readUInt32LE(12);
  if (glb.readUInt32LE(16) !== JSON_CHUNK) throw new Error(`"${name}": the first chunk is not JSON.`);
  const gltf = JSON.parse(glb.subarray(20, 20 + jsonLength).toString("utf8")) as Gltf;
  const binStart = 20 + jsonLength;
  if (binStart >= glb.length) return { gltf, bin: Buffer.alloc(0) };
  if (glb.readUInt32LE(binStart + 4) !== BIN_CHUNK) throw new Error(`"${name}": the second chunk is not binary data.`);
  return { gltf, bin: glb.subarray(binStart + 8, binStart + 8 + glb.readUInt32LE(binStart)) };
}

/** `true` when all data of the file is in its one binary chunk. The build steps change only such files. */
export function hasOneInnerBuffer(gltf: Gltf): boolean {
  return (gltf.buffers ?? []).length === 1 && gltf.buffers![0]!.uri === undefined;
}

export function writeGlb(gltf: Gltf, bin: Buffer): Buffer {
  let json = Buffer.from(JSON.stringify(gltf), "utf8");
  json = Buffer.concat([json, Buffer.alloc(pad4(json.length), 0x20)]);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(GLB_MAGIC, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + json.length + 8 + bin.length, 8);
  const jsonHead = Buffer.alloc(8);
  jsonHead.writeUInt32LE(json.length, 0);
  jsonHead.writeUInt32LE(JSON_CHUNK, 4);
  const binHead = Buffer.alloc(8);
  binHead.writeUInt32LE(bin.length, 0);
  binHead.writeUInt32LE(BIN_CHUNK, 4);
  return Buffer.concat([header, jsonHead, json, binHead, bin]);
}

/**
 * Writes the data of each buffer view of buffer 0 again, in the order of the file, each at a multiple of 4 bytes.
 * `replaced` gives new data for a view, by its index. `place` sets the new offset and length of a view.
 */
export function rebuildBin(
  gltf: Gltf,
  bin: Buffer,
  replaced: ReadonlyMap<number, Uint8Array>,
  place: (view: View, index: number, byteOffset: number, byteLength: number) => void,
): Buffer {
  const views = gltf.bufferViews ?? [];
  const parts: Uint8Array[] = [];
  let offset = 0;
  const order = views
    .map((view, index) => ({ view, index }))
    .filter(({ view }) => view.buffer === 0)
    .sort((a, b) => (a.view.byteOffset ?? 0) - (b.view.byteOffset ?? 0));
  for (const { view, index } of order) {
    const data = replaced.get(index) ?? bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength);
    const padding = Buffer.alloc(pad4(data.length));
    parts.push(data, padding);
    place(view, index, offset, data.length);
    offset += data.length + padding.length;
  }
  gltf.buffers![0]!.byteLength = offset;
  return Buffer.concat(parts);
}
