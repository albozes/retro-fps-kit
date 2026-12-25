// Counts T-junctions in level models: a corner of one triangle that lies inside an edge of another triangle.
// In retro mode the snap moves that corner off the edge, and a thin gap opens.
// Usage: node tools/levels/tjunctions.ts [file.glb ...]
// Without files, it checks all files in game/assets/models/levels and level_parts.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { levelObjectRole } from "../../packages/client/src/view/levelRoles.ts";
import { findTJunctions } from "../../packages/client/src/view/tJunctions.ts";
import { gameFolder } from "../build/gameFolder.ts";

interface Accessor { bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string }
interface Gltf {
  accessors: Accessor[];
  bufferViews: { byteOffset?: number; byteLength: number; byteStride?: number }[];
  meshes: { name?: string; primitives: { attributes: Record<string, number>; indices?: number; material?: number; mode?: number }[] }[];
  materials?: { name?: string; alphaMode?: string }[];
  nodes: { name?: string; mesh?: number; children?: number[]; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }[];
  scenes: { nodes: number[] }[];
  scene?: number;
}

type Mat = number[];
const identity = (): Mat => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function multiply(a: Mat, b: Mat): Mat {
  const out = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c += 1) for (let r = 0; r < 4; r += 1) for (let k = 0; k < 4; k += 1) out[c * 4 + r]! += a[k * 4 + r]! * b[c * 4 + k]!;
  return out;
}
function local(node: Gltf["nodes"][number]): Mat {
  if (node.matrix) return node.matrix;
  const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = node.scale ?? [1, 1, 1];
  const [tx, ty, tz] = node.translation ?? [0, 0, 0];
  return [
    (1 - 2 * (y! * y! + z! * z!)) * sx!, 2 * (x! * y! + z! * w!) * sx!, 2 * (x! * z! - y! * w!) * sx!, 0,
    2 * (x! * y! - z! * w!) * sy!, (1 - 2 * (x! * x! + z! * z!)) * sy!, 2 * (y! * z! + x! * w!) * sy!, 0,
    2 * (x! * z! + y! * w!) * sz!, 2 * (y! * z! - x! * w!) * sz!, (1 - 2 * (x! * x! + y! * y!)) * sz!, 0,
    tx!, ty!, tz!, 1,
  ];
}

function read(gltf: Gltf, bin: Buffer, index: number): number[] {
  const accessor = gltf.accessors[index]!;
  const view = gltf.bufferViews[accessor.bufferView!]!;
  const size = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[accessor.type]!;
  const bytes = { 5126: 4, 5125: 4, 5123: 2, 5121: 1 }[accessor.componentType]!;
  const stride = view.byteStride ?? size * bytes;
  const start = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const out: number[] = [];
  for (let i = 0; i < accessor.count; i += 1) {
    for (let k = 0; k < size; k += 1) {
      const at = start + i * stride + k * bytes;
      out.push(accessor.componentType === 5126 ? bin.readFloatLE(at) : accessor.componentType === 5125 ? bin.readUInt32LE(at) : accessor.componentType === 5123 ? bin.readUInt16LE(at) : bin.readUInt8(at));
    }
  }
  return out;
}

export interface Triangles { positions: Float64Array; triangles: Uint32Array; names: string[]; owner: Uint32Array; materials: string[]; material: Uint32Array }

// `all` keeps clear, cutout and fx_ materials too (the overlap scan needs them).
export function loadTriangles(file: string, all = false): Triangles {
  const data = readFileSync(file);
  const jsonLength = data.readUInt32LE(12);
  const gltf = JSON.parse(data.subarray(20, 20 + jsonLength).toString()) as Gltf;
  const bin = data.subarray(20 + jsonLength + 8);
  const positions: number[] = [];
  const triangles: number[] = [];
  const owner: number[] = [];
  const names: string[] = [];
  const materials: string[] = [];
  const material: number[] = [];
  const visit = (index: number, parent: Mat) => {
    const node = gltf.nodes[index]!;
    const matrix = multiply(parent, local(node));
    // The game does not draw collision, navmesh and other data objects.
    if (node.mesh !== undefined && levelObjectRole(node.name ?? "") === "visible") {
      for (const primitive of gltf.meshes[node.mesh]!.primitives) {
        if ((primitive.mode ?? 4) !== 4) continue;
        const source = gltf.materials?.[primitive.material ?? -1];
        // Clear and cutout materials (decals, glass, tufts) do not close a surface.
        if (!all && source && (source.alphaMode ?? "OPAQUE") !== "OPAQUE") continue;
        if (!all && source?.name?.startsWith("fx_")) continue;
        const label = `${source?.name ?? "none"}${source && (source.alphaMode ?? "OPAQUE") !== "OPAQUE" ? ` (${source.alphaMode})` : ""}`;
        if (!materials.includes(label)) materials.push(label);
        const base = positions.length / 3;
        const p = read(gltf, bin, primitive.attributes.POSITION!);
        for (let i = 0; i < p.length; i += 3) {
          const [x, y, z] = [p[i]!, p[i + 1]!, p[i + 2]!];
          positions.push(matrix[0]! * x + matrix[4]! * y + matrix[8]! * z + matrix[12]!, matrix[1]! * x + matrix[5]! * y + matrix[9]! * z + matrix[13]!, matrix[2]! * x + matrix[6]! * y + matrix[10]! * z + matrix[14]!);
        }
        const indices = primitive.indices !== undefined ? read(gltf, bin, primitive.indices) : [...Array(p.length / 3).keys()];
        for (let i = 0; i < indices.length; i += 3) {
          triangles.push(base + indices[i]!, base + indices[i + 1]!, base + indices[i + 2]!);
          owner.push(names.length);
          material.push(materials.indexOf(label));
        }
        names.push(node.name ?? `mesh ${node.mesh}`);
      }
    }
    for (const child of node.children ?? []) visit(child, matrix);
  };
  for (const root of gltf.scenes[gltf.scene ?? 0]!.nodes) visit(root, identity());
  return { positions: new Float64Array(positions), triangles: new Uint32Array(triangles), names, owner: new Uint32Array(owner), materials, material: new Uint32Array(material) };
}

const root = `${gameFolder}/assets/models`;
if (import.meta.main) main();

function main(): void {
const files = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ["levels", "level_parts"].flatMap((folder) => readdirSync(join(root, folder)).filter((f) => f.endsWith(".glb")).map((f) => join(root, folder, f)));
for (const file of files) {
  const { positions, triangles, names, owner } = loadTriangles(file);
  const started = performance.now();
  const found = findTJunctions(positions, triangles);
  const ms = performance.now() - started;
  const byMesh = new Map<string, number>();
  for (const { triangle } of found) byMesh.set(names[owner[triangle]!]!, (byMesh.get(names[owner[triangle]!]!) ?? 0) + 1);
  const top = [...byMesh].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([n, c]) => `${n} ${c}`).join(", ");
  console.log(`${file}: ${triangles.length / 3} triangles, ${found.length} T-junctions (${ms.toFixed(0)} ms). Most: ${top}`);
}
}
