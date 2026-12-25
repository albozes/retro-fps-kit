// Finds faces that lie in nearly the same plane and cover each other: the cause of z-fighting.
// "same" faces point the same way (a rug on a floor). "back" faces point away from each other (the top of a floor and
// the bottom of the box under it): these fight only where a material draws its back side.
// Usage: node tools/levels/overlaps.ts [--gap 0.03] [--min 0.01] [file.glb ...]
// Without files, it checks all files in game/assets/models/levels and level_parts.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { overlapArea } from "../../packages/client/src/view/layers.ts";
import { loadTriangles } from "./tjunctions.ts";
import { gameFolder } from "../build/gameFolder.ts";

export interface Overlap { a: number; b: number; facing: "same" | "back"; gap: number; area: number }

// gap: the largest distance between the planes (m). min: the smallest overlap area to report (m²).
export function findOverlaps(positions: Float64Array, triangles: Uint32Array, gap = 0.03, min = 0.01): Overlap[] {
  const count = triangles.length / 3;
  const normal = new Float64Array(count * 3);
  const plane = new Float64Array(count);
  const box = new Float64Array(count * 6);
  const p = (t: number, k: number, axis: number) => positions[triangles[t * 3 + k]! * 3 + axis]!;
  const good = new Uint8Array(count);
  for (let t = 0; t < count; t += 1) {
    const ux = p(t, 1, 0) - p(t, 0, 0), uy = p(t, 1, 1) - p(t, 0, 1), uz = p(t, 1, 2) - p(t, 0, 2);
    const vx = p(t, 2, 0) - p(t, 0, 0), vy = p(t, 2, 1) - p(t, 0, 1), vz = p(t, 2, 2) - p(t, 0, 2);
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz);
    if (length < 1e-8) continue;
    good[t] = 1;
    normal.set([nx / length, ny / length, nz / length], t * 3);
    plane[t] = (nx * p(t, 0, 0) + ny * p(t, 0, 1) + nz * p(t, 0, 2)) / length;
    for (let axis = 0; axis < 3; axis += 1) {
      box[t * 6 + axis] = Math.min(p(t, 0, axis), p(t, 1, axis), p(t, 2, axis)) - gap;
      box[t * 6 + 3 + axis] = Math.max(p(t, 0, axis), p(t, 1, axis), p(t, 2, axis)) + gap;
    }
  }
  const CELL = 1;
  const cells = new Map<string, number[]>();
  for (let t = 0; t < count; t += 1) {
    if (!good[t]) continue;
    for (let x = Math.floor(box[t * 6]! / CELL); x <= Math.floor(box[t * 6 + 3]! / CELL); x += 1)
      for (let y = Math.floor(box[t * 6 + 1]! / CELL); y <= Math.floor(box[t * 6 + 4]! / CELL); y += 1)
        for (let z = Math.floor(box[t * 6 + 2]! / CELL); z <= Math.floor(box[t * 6 + 5]! / CELL); z += 1) {
          const key = `${x},${y},${z}`;
          const list = cells.get(key);
          if (list) list.push(t);
          else cells.set(key, [t]);
        }
  }
  const seen = new Set<number>();
  const found: Overlap[] = [];
  for (const list of cells.values()) {
    for (let i = 0; i < list.length; i += 1) {
      const a = list[i]!;
      for (let j = i + 1; j < list.length; j += 1) {
        const b = list[j]!;
        const dot = normal[a * 3]! * normal[b * 3]! + normal[a * 3 + 1]! * normal[b * 3 + 1]! + normal[a * 3 + 2]! * normal[b * 3 + 2]!;
        if (Math.abs(dot) < 0.999) continue;
        let apart = false;
        for (let axis = 0; axis < 3 && !apart; axis += 1) apart = box[a * 6 + axis]! > box[b * 6 + 3 + axis]! || box[b * 6 + axis]! > box[a * 6 + 3 + axis]!;
        if (apart) continue;
        const key = a * count + b;
        if (seen.has(key)) continue;
        seen.add(key);
        // The distance of each corner of b to the plane of a.
        let far = 0;
        for (let k = 0; k < 3; k += 1) {
          const d = normal[a * 3]! * p(b, k, 0) + normal[a * 3 + 1]! * p(b, k, 1) + normal[a * 3 + 2]! * p(b, k, 2) - plane[a]!;
          far = Math.max(far, Math.abs(d));
        }
        if (far > gap) continue;
        const area = overlapArea(p, a, b, normal[a * 3]!, normal[a * 3 + 1]!, normal[a * 3 + 2]!);
        if (area < min) continue;
        found.push({ a, b, facing: dot > 0 ? "same" : "back", gap: far, area });
      }
    }
  }
  return found;
}

const root = `${gameFolder}/assets/models`;
if (import.meta.main) main();

function main(): void {
  const args = process.argv.slice(2);
  const option = (name: string, fallback: number) => {
    const at = args.indexOf(name);
    if (at < 0) return fallback;
    const value = Number(args[at + 1]);
    args.splice(at, 2);
    return value;
  };
  const gap = option("--gap", 0.03);
  const min = option("--min", 0.01);
  const files = args.length
    ? args
    : ["levels", "level_parts"].flatMap((folder) => readdirSync(join(root, folder)).filter((f) => f.endsWith(".glb")).map((f) => join(root, folder, f)));
  for (const file of files) {
    const { positions, triangles, names, owner, materials, material } = loadTriangles(file, true);
    const found = findOverlaps(positions, triangles, gap, min);
    const groups = new Map<string, { area: number; gap: number; pairs: number; center: number[] }>();
    for (const { a, b, facing, gap: apart, area } of found) {
      const one = `${names[owner[a]!]} [${materials[material[a]!]}]`;
      const two = `${names[owner[b]!]} [${materials[material[b]!]}]`;
      const key = `${facing} ${one < two ? `${one} + ${two}` : `${two} + ${one}`}`;
      const group = groups.get(key) ?? { area: 0, gap: 0, pairs: 0, center: [0, 0, 0] };
      group.area += area;
      group.gap = Math.max(group.gap, apart);
      group.pairs += 1;
      for (let axis = 0; axis < 3; axis += 1) group.center[axis]! += positions[triangles[a * 3]! * 3 + axis]!;
      groups.set(key, group);
    }
    const total = [...groups.values()].reduce((sum, g) => sum + g.area, 0);
    console.log(`${file}: ${found.length} overlapping pairs, ${total.toFixed(2)} m²`);
    for (const [key, g] of [...groups].sort((x, y) => y[1].area - x[1].area).slice(0, 25)) {
      const c = g.center.map((value) => (value / g.pairs).toFixed(1)).join(",");
      console.log(`  ${g.area.toFixed(2)} m², gap ≤ ${(g.gap * 100).toFixed(1)} cm, at ${c}: ${key}`);
    }
  }
}
