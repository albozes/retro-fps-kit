// Loads a GLB file in Node with the three.js GLTFLoader. Images are removed first: Node cannot decode them, and the
// grip solver needs only meshes, skins, nodes and clips.
import { readFileSync } from "node:fs";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";

const MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;

/** The GLB with its JSON chunk changed: no images, textures or samplers, and no texture slots in the materials. */
function withoutImages(bytes: Buffer): ArrayBuffer {
  if (bytes.readUInt32LE(0) !== MAGIC) throw new Error("Not a GLB file.");
  const jsonLength = bytes.readUInt32LE(12);
  if (bytes.readUInt32LE(16) !== JSON_CHUNK) throw new Error("The GLB has no JSON chunk first.");
  const json = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString("utf8"));
  delete json.images;
  delete json.textures;
  delete json.samplers;
  for (const material of json.materials ?? []) {
    const pbr = material.pbrMetallicRoughness ?? {};
    delete pbr.baseColorTexture;
    delete pbr.metallicRoughnessTexture;
    delete material.normalTexture;
    delete material.occlusionTexture;
    delete material.emissiveTexture;
    delete material.extensions;
  }
  let text = JSON.stringify(json);
  while (Buffer.byteLength(text) % 4 !== 0) text += " ";
  const jsonBytes = Buffer.from(text, "utf8");
  const rest = bytes.subarray(20 + jsonLength);
  const out = Buffer.alloc(12 + 8 + jsonBytes.length + rest.length);
  out.writeUInt32LE(MAGIC, 0);
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(out.length, 8);
  out.writeUInt32LE(jsonBytes.length, 12);
  out.writeUInt32LE(JSON_CHUNK, 16);
  jsonBytes.copy(out, 20);
  rest.copy(out, 20 + jsonBytes.length);
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.length);
}

export function loadGlb(path: string): Promise<GLTF> {
  const data = withoutImages(readFileSync(path));
  return new Promise((resolve, reject) => new GLTFLoader().parse(data, "", resolve, reject));
}
