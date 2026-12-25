/**
 * Layers: a face that lies a little in front of another face that points the same way (window bars on a window, letters on
 * a wall, a carpet on a floor). In retro mode the snap moves the depth of both faces, and the face behind came through in
 * patches. Each face gets a layer number: 0 for a face with nothing behind it, 1 more than the face
 * behind it for the others. The shader of `createMaterial` draws each layer a little in front of the layer below it.
 *
 * `findLayers` has no three.js code. Positions are x, y, z triples in one space for all triangles.
 * `liftLayers` gives the meshes of a level scene the layer numbers as a vertex attribute.
 */
import { BufferAttribute } from "three";
import type { Mesh, Object3D } from "three";
import { cornersOf, gatherSurfaces, ownGeometry } from "./tJunctions.ts";
import type { Surfaces } from "./tJunctions.ts";

/** Meters. A face this near in front of a face that points the same way is a layer on it. */
export const LAYER_GAP = 0.03;
/** The highest layer number. Window bars on a window on a wall need 2. */
export const MAX_LAYER = 7;
/** Square meters. A smaller overlap is a touch at an edge. */
const MIN_OVERLAP = 1e-4;
/** Meters. Faces nearer than this are in one plane: the smaller face is the layer. */
const SAME_PLANE = 0.0005;
/** Meters. The side of a cell of the search grid. */
const CELL = 1;

type V2 = [number, number];
function clip(subject: V2[], a: V2, b: V2, side: number): V2[] {
  const out: V2[] = [];
  const inside = (p: V2) => side * ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) > 1e-12;
  for (let i = 0; i < subject.length; i += 1) {
    const p = subject[i]!;
    const q = subject[(i + 1) % subject.length]!;
    const pin = inside(p);
    if (pin) out.push(p);
    if (pin !== inside(q)) {
      const dx = q[0] - p[0], dy = q[1] - p[1];
      const ex = b[0] - a[0], ey = b[1] - a[1];
      const t = (ex * (p[1] - a[1]) - ey * (p[0] - a[0])) / (ey * dx - ex * dy);
      out.push([p[0] + t * dx, p[1] + t * dy]);
    }
  }
  return out;
}
function area(poly: V2[]): number {
  let sum = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const p = poly[i]!, q = poly[(i + 1) % poly.length]!;
    sum += p[0] * q[1] - q[0] * p[1];
  }
  return sum / 2;
}

/**
 * The area where two triangles cover each other, seen along the normal of triangle a. `p(t, k, axis)` gives corner k of
 * triangle t. The normal is a unit vector.
 */
export function overlapArea(p: (t: number, k: number, axis: number) => number, a: number, b: number, nx: number, ny: number, nz: number): number {
  const [ex, ey, ez] = Math.abs(nx) < 0.9 ? [0, -nz, ny] : [nz, 0, -nx];
  const el = Math.hypot(ex, ey, ez);
  const ux = ex / el, uy = ey / el, uz = ez / el;
  const vx = ny * uz - nz * uy, vy = nz * ux - nx * uz, vz = nx * uy - ny * ux;
  const flat = (t: number): V2[] => [0, 1, 2].map((k) => [
    ux * p(t, k, 0) + uy * p(t, k, 1) + uz * p(t, k, 2),
    vx * p(t, k, 0) + vy * p(t, k, 1) + vz * p(t, k, 2),
  ]);
  let poly = flat(b);
  const edges = flat(a);
  const side = Math.sign(area(edges));
  for (let k = 0; k < 3 && poly.length > 0; k += 1) poly = clip(poly, edges[k]!, edges[(k + 1) % 3]!, side);
  return poly.length < 3 ? 0 : Math.abs(area(poly));
}

/** Gives each triangle its layer number. `triangles` has three vertex indices for each triangle. */
export function findLayers(positions: ArrayLike<number>, triangles: ArrayLike<number>, gap = LAYER_GAP): Uint8Array {
  const count = Math.floor(triangles.length / 3);
  const p = (t: number, k: number, axis: number) => positions[triangles[t * 3 + k]! * 3 + axis]!;
  const normal = new Float64Array(count * 3);
  const plane = new Float64Array(count);
  const size = new Float64Array(count);
  const box = new Float64Array(count * 6);
  const good = new Uint8Array(count);
  const cells = new Map<number, number[]>();
  // The cell key holds the direction of the face too, so a cell holds only faces that point about the same way.
  // Faces near the border of two directions can miss each other. Level faces mostly point along an axis.
  const direction = new Int32Array(count);
  const key = (x: number, y: number, z: number, t: number) => (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791) ^ Math.imul(direction[t]!, 2654435761)) | 0;
  for (let t = 0; t < count; t += 1) {
    const ux = p(t, 1, 0) - p(t, 0, 0), uy = p(t, 1, 1) - p(t, 0, 1), uz = p(t, 1, 2) - p(t, 0, 2);
    const vx = p(t, 2, 0) - p(t, 0, 0), vy = p(t, 2, 1) - p(t, 0, 1), vz = p(t, 2, 2) - p(t, 0, 2);
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz);
    if (length < 1e-8) continue;
    good[t] = 1;
    size[t] = length / 2;
    normal[t * 3] = nx / length;
    normal[t * 3 + 1] = ny / length;
    normal[t * 3 + 2] = nz / length;
    plane[t] = (nx * p(t, 0, 0) + ny * p(t, 0, 1) + nz * p(t, 0, 2)) / length;
    direction[t] = (Math.round((nx / length) * 4) + 4) * 81 + (Math.round((ny / length) * 4) + 4) * 9 + (Math.round((nz / length) * 4) + 4);
    for (let axis = 0; axis < 3; axis += 1) {
      box[t * 6 + axis] = Math.min(p(t, 0, axis), p(t, 1, axis), p(t, 2, axis)) - gap;
      box[t * 6 + 3 + axis] = Math.max(p(t, 0, axis), p(t, 1, axis), p(t, 2, axis)) + gap;
    }
    const lo = [0, 1, 2].map((axis) => Math.floor(box[t * 6 + axis]! / CELL));
    const hi = [0, 1, 2].map((axis) => Math.floor(box[t * 6 + 3 + axis]! / CELL));
    for (let x = lo[0]!; x <= hi[0]!; x += 1) {
      for (let y = lo[1]!; y <= hi[1]!; y += 1) {
        for (let z = lo[2]!; z <= hi[2]!; z += 1) {
          const cell = key(x, y, z, t);
          const list = cells.get(cell);
          if (list) list.push(t);
          else cells.set(cell, [t]);
        }
      }
    }
  }
  // The pairs: back triangle, front triangle.
  const back: number[] = [];
  const front: number[] = [];
  for (const [cell, list] of cells) {
    for (let i = 0; i < list.length; i += 1) {
      const a = list[i]!;
      for (let j = i + 1; j < list.length; j += 1) {
        const b = list[j]!;
        // Two cells with one key put a triangle twice into a list.
        if (b === a) continue;
        const dot = normal[a * 3]! * normal[b * 3]! + normal[a * 3 + 1]! * normal[b * 3 + 1]! + normal[a * 3 + 2]! * normal[b * 3 + 2]!;
        if (dot < 0.999) continue;
        let apart = false;
        for (let axis = 0; axis < 3 && !apart; axis += 1) apart = box[a * 6 + axis]! > box[b * 6 + 3 + axis]! || box[b * 6 + axis]! > box[a * 6 + 3 + axis]!;
        if (apart) continue;
        // Each pair one time: in the cell of the low corner of the common box.
        const lowCell = key(
          Math.floor(Math.max(box[a * 6]!, box[b * 6]!) / CELL),
          Math.floor(Math.max(box[a * 6 + 1]!, box[b * 6 + 1]!) / CELL),
          Math.floor(Math.max(box[a * 6 + 2]!, box[b * 6 + 2]!) / CELL),
          a,
        );
        if (lowCell !== cell) continue;
        // The distance of each corner of b in front of the plane of a. All three corners must be on one side.
        let near = Infinity;
        let far = -Infinity;
        for (let k = 0; k < 3; k += 1) {
          const d = normal[a * 3]! * p(b, k, 0) + normal[a * 3 + 1]! * p(b, k, 1) + normal[a * 3 + 2]! * p(b, k, 2) - plane[a]!;
          near = Math.min(near, d);
          far = Math.max(far, d);
        }
        if (far - near > SAME_PLANE * 2 && Math.sign(near) !== Math.sign(far)) continue;
        if (Math.abs(near) > gap || Math.abs(far) > gap) continue;
        if (overlapArea(p, a, b, normal[a * 3]!, normal[a * 3 + 1]!, normal[a * 3 + 2]!) < MIN_OVERLAP) continue;
        const middle = (near + far) / 2;
        const bInFront = Math.abs(middle) < SAME_PLANE ? size[b]! < size[a]! || (size[b] === size[a] && b > a) : middle > 0;
        back.push(bInFront ? a : b);
        front.push(bInFront ? b : a);
      }
    }
  }
  const layers = new Uint8Array(count);
  // Each pass lifts a front face above its back face. A loop of faces stops at MAX_LAYER.
  for (let pass = 0, changed = true; changed && pass < MAX_LAYER; pass += 1) {
    changed = false;
    for (let i = 0; i < back.length; i += 1) {
      const want = Math.min(MAX_LAYER, layers[back[i]!]! + 1);
      if (layers[front[i]!]! < want) {
        layers[front[i]!] = want;
        changed = true;
      }
    }
  }
  return layers;
}

/** The name of the vertex attribute with the layer number. `createMaterial` reads it in retro mode. */
export const LIFT_ATTRIBUTE = "retroLift";

export interface LiftResult {
  /** Triangles with a layer number above 0. */
  readonly lifted: number;
  /** The meshes that got the attribute. */
  readonly meshes: number;
}

/**
 * Gives the surface meshes of a level scene their layer numbers. A lifted triangle gets its own three vertices, so the
 * number does not run into the triangles next to it. Call it after `closeTJunctions`, on the same scene.
 * A mesh without the attribute reads 0: three.js leaves the default value of a missing attribute at 0.
 */
export function liftLayers(scene: Object3D, only?: readonly Mesh[]): LiftResult {
  const surfaces = gatherSurfaces(scene, only);
  return applyLayers(scene, surfaces, findLayers(surfaces.positions, surfaces.triangles));
}

/** The second half of `liftLayers`: gives the meshes the layer numbers that `findLayers` found. */
export function applyLayers(scene: Object3D, surfaces: Surfaces, layers: Uint8Array): LiftResult {
  const { meshes, firstTriangle } = surfaces;
  let lifted = 0;
  let changed = 0;
  meshes.forEach((mesh, m) => {
    const start = firstTriangle[m]!;
    const end = firstTriangle[m + 1] ?? layers.length;
    let count = 0;
    for (let t = start; t < end; t += 1) if (layers[t]! > 0) count += 1;
    if (count === 0) return;
    lifted += count;
    changed += 1;
    const geometry = ownGeometry(scene, mesh);
    const corners = cornersOf(geometry);
    const vertices = geometry.getAttribute("position").count;
    const total = vertices + count * 3;
    const lift = new Float32Array(total);
    const names = Object.keys(geometry.attributes);
    const copies = names.map((name) => {
      const old = geometry.getAttribute(name) as BufferAttribute;
      const next = new BufferAttribute(new (old.array.constructor as new (length: number) => typeof old.array)(total * old.itemSize), old.itemSize, old.normalized);
      if ((old as { isInterleavedBufferAttribute?: boolean }).isInterleavedBufferAttribute) {
        for (let v = 0; v < vertices; v += 1) for (let k = 0; k < old.itemSize; k += 1) next.setComponent(v, k, old.getComponent(v, k));
      } else {
        next.array.set(old.array.subarray(0, vertices * old.itemSize));
      }
      return { old, next };
    });
    const index: number[] = [];
    let next = vertices;
    for (let t = start; t < end; t += 1) {
      const local = (t - start) * 3;
      const layer = layers[t]!;
      if (layer === 0) {
        index.push(corners[local]!, corners[local + 1]!, corners[local + 2]!);
        continue;
      }
      for (let k = 0; k < 3; k += 1) {
        const source = corners[local + k]!;
        for (const { old, next: attribute } of copies) for (let c = 0; c < old.itemSize; c += 1) attribute.setComponent(next, c, old.getComponent(source, c));
        lift[next] = layer;
        index.push(next);
        next += 1;
      }
    }
    names.forEach((name, i) => geometry.setAttribute(name, copies[i]!.next));
    geometry.setAttribute(LIFT_ATTRIBUTE, new BufferAttribute(lift, 1));
    // The triangles keep their order, so the material groups stay valid.
    geometry.setIndex(index);
  });
  return { lifted, meshes: changed };
}
