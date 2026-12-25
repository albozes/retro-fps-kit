// A signed distance grid of a weapon mesh, in a box around a grip. Negative inside the mesh.
// Only a band near the surface has exact values. Farther away the value is the band width with the right sign.
import { Box3, Triangle, Vector3 } from "three";

export class DistanceGrid {
  private readonly values: Float32Array;
  private readonly size: [number, number, number];

  /**
   * `triangles` in weapon model space. `box` is the part of space the hand can reach. `cell` and `band` in meters.
   * The inside test counts the surface crossings along +z in each column, so the mesh must be closed along z.
   * `solids` are inside too: a plate thinner than a finger step does not stop a finger without a solid behind it.
   */
  readonly box: Box3;
  readonly cell: number;
  readonly band: number;

  constructor(triangles: readonly Triangle[], box: Box3, cell = 0.002, band = 0.015, solids: readonly Box3[] = []) {
    this.box = box;
    this.cell = cell;
    this.band = band;
    const span = box.getSize(new Vector3());
    this.size = [Math.ceil(span.x / cell) + 1, Math.ceil(span.y / cell) + 1, Math.ceil(span.z / cell) + 1];
    const [nx, ny, nz] = this.size;
    const distance = new Float32Array(nx * ny * nz).fill(band);
    const point = new Vector3();
    const closest = new Vector3();
    const bounds = new Box3();
    // Exact distances in the band around each triangle.
    for (const triangle of triangles) {
      bounds.setFromPoints([triangle.a, triangle.b, triangle.c]).expandByScalar(band);
      if (!bounds.intersectsBox(box)) continue;
      const [x0, y0, z0] = this.indexOf(bounds.min);
      const [x1, y1, z1] = this.indexOf(bounds.max);
      for (let x = Math.max(0, x0); x <= Math.min(nx - 1, x1 + 1); x += 1) {
        for (let y = Math.max(0, y0); y <= Math.min(ny - 1, y1 + 1); y += 1) {
          for (let z = Math.max(0, z0); z <= Math.min(nz - 1, z1 + 1); z += 1) {
            this.centre(x, y, z, point);
            const d = triangle.closestPointToPoint(point, closest).distanceTo(point);
            const i = (x * ny + y) * nz + z;
            if (d < distance[i]!) distance[i] = d;
          }
        }
      }
    }
    // The sign: count the crossings of each column along +z.
    const hits: number[] = [];
    for (let x = 0; x < nx; x += 1) {
      for (let y = 0; y < ny; y += 1) {
        this.centre(x, y, 0, point);
        hits.length = 0;
        for (const triangle of triangles) {
          // A column exactly on an edge would count the crossing twice (once for each triangle of the edge).
          const z = crossZ(triangle, point.x + 1.37e-7, point.y + 2.71e-7);
          if (z !== undefined) hits.push(z);
        }
        if (hits.length < 2) continue;
        hits.sort((a, b) => a - b);
        for (let k = 0; k + 1 < hits.length; k += 2) {
          for (let z = Math.max(0, Math.ceil((hits[k]! - box.min.z) / cell)); z < nz; z += 1) {
            if (box.min.z + z * cell > hits[k + 1]!) break;
            const i = (x * ny + y) * nz + z;
            distance[i] = -distance[i]!;
          }
        }
      }
    }
    for (const solid of solids) {
      const middle = solid.getCenter(new Vector3());
      const half = solid.getSize(new Vector3()).multiplyScalar(0.5);
      for (let x = 0; x < nx; x += 1) for (let y = 0; y < ny; y += 1) for (let z = 0; z < nz; z += 1) {
        this.centre(x, y, z, point).sub(middle);
        const [dx, dy, dz] = [Math.abs(point.x) - half.x, Math.abs(point.y) - half.y, Math.abs(point.z) - half.z];
        const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0), Math.max(dz, 0));
        const i = (x * ny + y) * nz + z;
        distance[i] = Math.max(-band, Math.min(distance[i]!, outside + Math.min(0, Math.max(dx, dy, dz))));
      }
    }
    this.values = distance;
  }

  private indexOf(p: Vector3): [number, number, number] {
    return [
      Math.floor((p.x - this.box.min.x) / this.cell),
      Math.floor((p.y - this.box.min.y) / this.cell),
      Math.floor((p.z - this.box.min.z) / this.cell),
    ];
  }

  private centre(x: number, y: number, z: number, out: Vector3): Vector3 {
    return out.set(this.box.min.x + x * this.cell, this.box.min.y + y * this.cell, this.box.min.z + z * this.cell);
  }

  /** The signed distance at a point in weapon model space, in meters. Outside the box: the band width. */
  at(p: Vector3): number {
    const [nx, ny, nz] = this.size;
    const fx = (p.x - this.box.min.x) / this.cell;
    const fy = (p.y - this.box.min.y) / this.cell;
    const fz = (p.z - this.box.min.z) / this.cell;
    if (fx < 0 || fy < 0 || fz < 0 || fx >= nx - 1 || fy >= ny - 1 || fz >= nz - 1) return this.band;
    const x = Math.floor(fx);
    const y = Math.floor(fy);
    const z = Math.floor(fz);
    const tx = fx - x;
    const ty = fy - y;
    const tz = fz - z;
    const v = (i: number, j: number, k: number) => this.values[((x + i) * ny + (y + j)) * nz + (z + k)]!;
    const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
    return lerp(
      lerp(lerp(v(0, 0, 0), v(0, 0, 1), tz), lerp(v(0, 1, 0), v(0, 1, 1), tz), ty),
      lerp(lerp(v(1, 0, 0), v(1, 0, 1), tz), lerp(v(1, 1, 0), v(1, 1, 1), tz), ty),
      tx,
    );
  }
}

/** The z where a vertical line through (x, y) crosses the triangle, or undefined. Edges count for both triangles. */
function crossZ({ a, b, c }: Triangle, x: number, y: number): number | undefined {
  const d = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
  if (Math.abs(d) < 1e-14) return undefined;
  const u = ((b.x - x) * (c.y - y) - (c.x - x) * (b.y - y)) / d;
  const v = ((c.x - x) * (a.y - y) - (a.x - x) * (c.y - y)) / d;
  const w = 1 - u - v;
  if (u < 0 || v < 0 || w < 0) return undefined;
  return u * a.z + v * b.z + w * c.z;
}
