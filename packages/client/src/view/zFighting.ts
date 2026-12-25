import type { BufferGeometry, Mesh } from "three";
import { Vector3 } from "three";

/** Two drawn faces that lie in one plane, face the same way and overlap. The player sees them flicker. */
export interface Flicker {
  readonly meshes: readonly [string, string];
  /** The middle of the overlap, in meters. */
  readonly at: readonly [number, number, number];
  readonly normal: readonly [number, number, number];
  /** The area of the overlap in square meters. */
  readonly area: number;
}

type Flat = readonly [number, number];

interface Face {
  readonly mesh: string;
  readonly normal: Vector3;
  readonly offset: number;
  readonly points: readonly Vector3[];
  readonly low: Vector3;
  readonly high: Vector3;
}

const area2 = (shape: readonly Flat[]): number =>
  shape.reduce((sum, [x, y], i) => sum + x * shape[(i + 1) % shape.length]![1] - shape[(i + 1) % shape.length]![0] * y, 0);

/** The common part of two convex shapes (Sutherland-Hodgman). Both run counterclockwise. */
function clip(shape: readonly Flat[], by: readonly Flat[]): Flat[] {
  let out = [...shape];
  for (let i = 0; i < by.length && out.length > 0; i += 1) {
    const [ax, ay] = by[i]!;
    const [bx, by2] = by[(i + 1) % by.length]!;
    const side = ([x, y]: Flat) => (bx - ax) * (y - ay) - (by2 - ay) * (x - ax);
    const next: Flat[] = [];
    out.forEach((point, k) => {
      const before = out[(k + out.length - 1) % out.length]!;
      const [now, last] = [side(point), side(before)];
      if (now >= 0 !== last >= 0) {
        const t = last / (last - now);
        next.push([before[0] + (point[0] - before[0]) * t, before[1] + (point[1] - before[1]) * t]);
      }
      if (now >= 0) next.push(point);
    });
    out = next;
  }
  return out;
}

function facesOf(mesh: Mesh<BufferGeometry>, name: string): Face[] {
  const { index, attributes } = mesh.geometry;
  const position = attributes.position!;
  const count = index?.count ?? position.count;
  const faces: Face[] = [];
  for (let i = 0; i < count; i += 3) {
    const points = [0, 1, 2].map((k) => new Vector3().fromBufferAttribute(position, index ? index.getX(i + k) : i + k).applyMatrix4(mesh.matrixWorld));
    const normal = points[1]!.clone().sub(points[0]!).cross(points[2]!.clone().sub(points[0]!));
    if (normal.length() < 1e-6) continue;
    normal.normalize();
    faces.push({
      mesh: name,
      normal,
      offset: normal.dot(points[0]!),
      points,
      low: points[0]!.clone().min(points[1]!).min(points[2]!),
      high: points[0]!.clone().max(points[1]!).max(points[2]!),
    });
  }
  return faces;
}

/** Finds the faces that flicker. `gap`: planes closer than this count as one. `smallest`: ignore smaller overlaps (square meters). */
export function findZFighting(meshes: readonly Mesh<BufferGeometry>[], gap = 0.004, smallest = 0.002): Flicker[] {
  const faces = meshes.flatMap((mesh, i) => facesOf(mesh, mesh.name || String(i))).sort((a, b) => a.low.x - b.low.x);
  const found: Flicker[] = [];
  faces.forEach((a, i) => {
    for (let k = i + 1; k < faces.length && faces[k]!.low.x <= a.high.x + gap; k += 1) {
      const b = faces[k]!;
      if (b.low.y > a.high.y + gap || b.high.y < a.low.y - gap || b.low.z > a.high.z + gap || b.high.z < a.low.z - gap) continue;
      if (a.normal.dot(b.normal) < 0.99999 || Math.abs(a.offset - b.offset) > gap) continue;
      const u = Math.abs(a.normal.y) > 0.9 ? new Vector3(0, 0, 1) : new Vector3(0, 1, 0).cross(a.normal).normalize();
      const right = Math.abs(a.normal.y) > 0.9 ? u.cross(a.normal).normalize() : u;
      const up = a.normal.clone().cross(right);
      const flat = (face: Face): Flat[] => face.points.map((p) => [p.dot(right), p.dot(up)]);
      const common = clip(flat(a), flat(b));
      const area = area2(common) / 2;
      if (area < smallest) continue;
      const middle = common.reduce(([x, y], p) => [x + p[0] / common.length, y + p[1] / common.length], [0, 0]);
      const at = right.clone().multiplyScalar(middle[0]!).addScaledVector(up, middle[1]!).addScaledVector(a.normal, a.offset);
      found.push({ meshes: [a.mesh, b.mesh], at: at.toArray(), normal: a.normal.toArray(), area });
    }
  });
  return found.sort((a, b) => b.area - a.area);
}
