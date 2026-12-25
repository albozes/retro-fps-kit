/**
 * T-junctions: a corner of one triangle that lies inside an edge of another triangle. Kit pieces make many of them,
 * because the edge of one piece meets several smaller pieces. In retro mode the vertex snap moves each corner to its
 * own grid point, the corner leaves the edge, and a thin gap opens. A triangle that gets a corner
 * of its own at each such point closes the gap: the shared point then snaps to the same place on both sides.
 *
 * `findTJunctions` has no three.js code. Positions are x, y, z triples in one space for all triangles.
 * `closeTJunctions` splits the triangles of the meshes in a level scene.
 */
import { BufferAttribute, Matrix4, Mesh, Vector3 } from "three";
import type { BufferGeometry, Object3D } from "three";

/**
 * Debug launch flag `seams=0`: the level keeps its T-junctions, for picture comparisons.
 */
export const CLOSE_SEAMS = globalThis.location === undefined || new URLSearchParams(globalThis.location.search).get("seams") !== "0";

/** Meters. A corner nearer than this to an edge lies on the edge. */
export const ON_EDGE = 0.001;
/** Meters. The side of a cell of the search grid. */
const CELL = 0.1;


export interface TJunction {
  /** The triangle (index into the triangle list, not into the index array). */
  readonly triangle: number;
  /** The edge: 0 is corner 0 to 1, 1 is corner 1 to 2, 2 is corner 2 to 0. */
  readonly edge: number;
  /** From 0 at the first corner of the edge to 1 at the second. */
  readonly t: number;
  /** The vertex that lies on the edge. */
  readonly vertex: number;
}

const cellOf = (value: number) => Math.floor(value / CELL);
const hash = (x: number, y: number, z: number) => (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) | 0;
/** Positions nearer than 0.1 mm are one position. */
const quantize = (value: number) => Math.round(value * 1e4);

/** Gives each vertex the id of its position. Vertices with one position (split for normals or uv) get one id. */
function positionIds(positions: ArrayLike<number>): { ids: Uint32Array; first: number[] } {
  const count = positions.length / 3;
  const ids = new Uint32Array(count);
  const first: number[] = [];
  const buckets = new Map<number, number[]>();
  for (let v = 0; v < count; v += 1) {
    const qx = quantize(positions[v * 3]!), qy = quantize(positions[v * 3 + 1]!), qz = quantize(positions[v * 3 + 2]!);
    const key = hash(qx, qy, qz);
    const bucket = buckets.get(key);
    let id = -1;
    for (const other of bucket ?? []) {
      const o = first[other]! * 3;
      if (quantize(positions[o]!) === qx && quantize(positions[o + 1]!) === qy && quantize(positions[o + 2]!) === qz) {
        id = other;
        break;
      }
    }
    if (id < 0) {
      id = first.length;
      first.push(v);
      if (bucket) bucket.push(id);
      else buckets.set(key, [id]);
    }
    ids[v] = id;
  }
  return { ids, first };
}

/** Finds each vertex that lies inside an edge of a triangle. `triangles` has three vertex indices for each triangle. */
export function findTJunctions(positions: ArrayLike<number>, triangles: ArrayLike<number>): TJunction[] {
  const { ids, first } = positionIds(positions);
  const at = (id: number, k: number) => positions[first[id]! * 3 + k]!;
  // The search grid of the positions.
  // A position near a cell border goes into each cell within ON_EDGE. So the cells that an edge passes through are enough.
  const grid = new Map<number, number[]>();
  for (let id = 0; id < first.length; id += 1) {
    const x = at(id, 0), y = at(id, 1), z = at(id, 2);
    for (let cx = cellOf(x - ON_EDGE); cx <= cellOf(x + ON_EDGE); cx += 1) {
      for (let cy = cellOf(y - ON_EDGE); cy <= cellOf(y + ON_EDGE); cy += 1) {
        for (let cz = cellOf(z - ON_EDGE); cz <= cellOf(z + ON_EDGE); cz += 1) {
          const cell = hash(cx, cy, cz);
          const list = grid.get(cell);
          if (list) list.push(id);
          else grid.set(cell, [id]);
        }
      }
    }
  }
  // Each edge one time: triangles that share an edge share the search. The points go from the lower id to the higher id.
  const edges = new Map<number, { id: number; t: number }[] | null>();
  const search = (a: number, b: number): { id: number; t: number }[] | null => {
    const ax = at(a, 0), ay = at(a, 1), az = at(a, 2);
    const dx = at(b, 0) - ax, dy = at(b, 1) - ay, dz = at(b, 2) - az;
    const lengthSq = dx * dx + dy * dy + dz * dz;
    const length = Math.sqrt(lengthSq);
    if (length < 3 * ON_EDGE) return null;
    let points: { id: number; t: number }[] | null = null;
    const check = (cell: number) => {
      const list = grid.get(cell);
      if (!list) return;
      for (const id of list) {
        if (id === a || id === b) continue;
        const px = at(id, 0) - ax, py = at(id, 1) - ay, pz = at(id, 2) - az;
        const t = (px * dx + py * dy + pz * dz) / lengthSq;
        if (t * length < ON_EDGE || (1 - t) * length < ON_EDGE) continue;
        const ox = px - t * dx, oy = py - t * dy, oz = pz - t * dz;
        if (ox * ox + oy * oy + oz * oz >= ON_EDGE * ON_EDGE) continue;
        // A point can be in more than one cell of the edge.
        if (points?.some((p) => p.id === id)) continue;
        (points ??= []).push({ id, t });
      }
    };
    // The cells that the edge passes through, in order (a 3D line walk).
    let cx = cellOf(ax), cy = cellOf(ay), cz = cellOf(az);
    const [ex, ey, ez] = [cellOf(ax + dx), cellOf(ay + dy), cellOf(az + dz)];
    const step = [Math.sign(dx), Math.sign(dy), Math.sign(dz)];
    const next = (start: number, cell: number, d: number) => (d === 0 ? Infinity : (((d > 0 ? cell + 1 : cell) * CELL - start) / d));
    const delta = (d: number) => (d === 0 ? Infinity : CELL / Math.abs(d));
    let tx = next(ax, cx, dx), ty = next(ay, cy, dy), tz = next(az, cz, dz);
    const [sx, sy, sz] = [delta(dx), delta(dy), delta(dz)];
    check(hash(cx, cy, cz));
    for (let guard = 0; (cx !== ex || cy !== ey || cz !== ez) && guard < 100000; guard += 1) {
      if (tx <= ty && tx <= tz) {
        if (tx > 1) break;
        cx += step[0]!;
        tx += sx;
      } else if (ty <= tz) {
        if (ty > 1) break;
        cy += step[1]!;
        ty += sy;
      } else {
        if (tz > 1) break;
        cz += step[2]!;
        tz += sz;
      }
      check(hash(cx, cy, cz));
    }
    return points;
  };
  const found: TJunction[] = [];
  const count = first.length;
  for (let triangle = 0; triangle < triangles.length / 3; triangle += 1) {
    for (let edge = 0; edge < 3; edge += 1) {
      const a = ids[triangles[triangle * 3 + edge]!]!;
      const b = ids[triangles[triangle * 3 + ((edge + 1) % 3)]!]!;
      if (a === b) continue;
      const [low, high] = a < b ? [a, b] : [b, a];
      const key = low * count + high;
      let points = edges.get(key);
      if (points === undefined) {
        points = search(low, high);
        edges.set(key, points);
      }
      for (const { id, t } of points ?? []) found.push({ triangle, edge, t: a === low ? t : 1 - t, vertex: first[id]! });
    }
  }
  return found;
}

/** Tells if an object is in a scene: its top parent is a scene. A removed level is not. */
export function inScene(object: Object3D): boolean {
  let top = object;
  while (top.parent) top = top.parent;
  return (top as { isScene?: boolean }).isScene === true;
}

export interface CloseResult {
  /** The points that went into an edge. */
  readonly junctions: number;
  /** The meshes that got new triangles. */
  readonly meshes: number;
  /** Triangles after the split minus triangles before. */
  readonly addedTriangles: number;
}

/** Tells if a mesh closes a surface: drawn by the view camera, opaque, not skinned, not instanced, no morph. */
function surfaceMesh(object: Object3D): object is Mesh {
  if (!(object instanceof Mesh) || !object.visible || !object.layers.isEnabled(0)) return false;
  const mesh = object as Mesh & { isSkinnedMesh?: boolean; isInstancedMesh?: boolean };
  if (mesh.isSkinnedMesh || mesh.isInstancedMesh || Object.keys(mesh.geometry.morphAttributes).length > 0) return false;
  if (!mesh.geometry.getAttribute("position")) return false;
  const materials = [mesh.material].flat();
  return materials.every((material) => material.visible && !material.transparent && material.alphaTest === 0);
}

/** The vertex indices of the triangles of a geometry, also for a geometry without an index. */
export function cornersOf(geometry: BufferGeometry): ArrayLike<number> {
  const index = geometry.getIndex();
  if (index) return index.array;
  return Uint32Array.from({ length: geometry.getAttribute("position").count }, (_, i) => i);
}

/** The opaque surface meshes of a scene with their triangles in world space, as one list. */
export interface Surfaces {
  readonly meshes: Mesh[];
  /** World x, y, z of each vertex of each mesh. The vertices of mesh m start at `firstVertex[m]`. */
  readonly positions: Float64Array;
  /** Three vertex numbers for each triangle. The triangles of mesh m start at `firstTriangle[m]`. */
  readonly triangles: Uint32Array;
  readonly firstVertex: number[];
  readonly firstTriangle: number[];
}

/** Collects the surface meshes of a scene (or only these meshes of it) and their triangles in world space. */
export function gatherSurfaces(scene: Object3D, only?: readonly Mesh[]): Surfaces {
  scene.updateMatrixWorld(true);
  const meshes: Mesh[] = [];
  if (only) meshes.push(...only.filter(surfaceMesh));
  else {
    scene.traverse((object) => {
      if (surfaceMesh(object)) meshes.push(object);
    });
  }
  const firstVertex: number[] = [];
  const firstTriangle: number[] = [];
  let vertexCount = 0;
  let triangleCount = 0;
  for (const mesh of meshes) {
    firstVertex.push(vertexCount);
    firstTriangle.push(triangleCount);
    vertexCount += mesh.geometry.getAttribute("position").count;
    triangleCount += Math.floor(cornersOf(mesh.geometry).length / 3);
  }
  const positions = new Float64Array(vertexCount * 3);
  const triangles = new Uint32Array(triangleCount * 3);
  const point = new Vector3();
  meshes.forEach((mesh, m) => {
    const position = mesh.geometry.getAttribute("position");
    for (let v = 0; v < position.count; v += 1) {
      point.fromBufferAttribute(position, v).applyMatrix4(mesh.matrixWorld);
      const at = (firstVertex[m]! + v) * 3;
      positions[at] = point.x;
      positions[at + 1] = point.y;
      positions[at + 2] = point.z;
    }
    const corners = cornersOf(mesh.geometry);
    for (let i = 0; i < Math.floor(corners.length / 3) * 3; i += 1) triangles[firstTriangle[m]! * 3 + i] = firstVertex[m]! + corners[i]!;
  });
  return { meshes, positions, triangles, firstVertex, firstTriangle };
}

/** Gives a mesh its own copy of its geometry when other meshes of the scene use the same geometry. */
export function ownGeometry(scene: Object3D, mesh: Mesh): BufferGeometry {
  let users = 0;
  scene.traverse((object) => {
    if (object instanceof Mesh && object.geometry === mesh.geometry) users += 1;
  });
  if (users > 1) mesh.geometry = mesh.geometry.clone();
  return mesh.geometry;
}

/**
 * Gives each triangle of the level a corner at each point where a corner of another triangle touches its edge.
 * The new triangles fan out from a new vertex in the middle of the old triangle. All attributes are interpolated.
 * Call it after the merge, on the scene that the level view shows. `only` limits the split to these meshes of the scene.
 */
export function closeTJunctions(scene: Object3D, only?: readonly Mesh[]): CloseResult {
  const surfaces = gatherSurfaces(scene, only);
  return splitAtJunctions(scene, surfaces, findTJunctions(surfaces.positions, surfaces.triangles));
}

/** The second half of `closeTJunctions`: splits the triangles at the points that `findTJunctions` found. */
export function splitAtJunctions(scene: Object3D, surfaces: Surfaces, found: readonly TJunction[]): CloseResult {
  const { meshes, positions, firstTriangle } = surfaces;
  // The points of each triangle, by mesh.
  const byMesh = new Map<number, Map<number, TJunction[]>>();
  let m = 0;
  for (const junction of [...found].sort((a, b) => a.triangle - b.triangle)) {
    while (m + 1 < meshes.length && junction.triangle >= firstTriangle[m + 1]!) m += 1;
    let list = byMesh.get(m);
    if (!list) byMesh.set(m, (list = new Map<number, TJunction[]>()));
    const local = junction.triangle - firstTriangle[m]!;
    const points = list.get(local);
    if (points) points.push(junction);
    else list.set(local, [junction]);
  }
  let added = 0;
  for (const [index, split] of byMesh) {
    const mesh = meshes[index]!;
    // A geometry that more than one mesh uses gets a copy for each mesh that changes.
    added += splitTriangles(ownGeometry(scene, mesh), split, positions, new Matrix4().copy(mesh.matrixWorld).invert());
  }
  return { junctions: found.length, meshes: byMesh.size, addedTriangles: added };
}

/** Splits the triangles of one geometry. Returns the number of added triangles. */
function splitTriangles(geometry: BufferGeometry, split: Map<number, TJunction[]>, world: Float64Array, toLocal: Matrix4): number {
  const corners = cornersOf(geometry);
  const names = Object.keys(geometry.attributes);
  const count = geometry.getAttribute("position").count;
  // Each split triangle adds one middle vertex and one vertex for each point on an edge.
  let extra = 0;
  for (const points of split.values()) extra += 1 + points.length;
  const attributes = names.map((name) => {
    const old = geometry.getAttribute(name) as BufferAttribute;
    const array = new (old.array.constructor as new (length: number) => typeof old.array)((count + extra) * old.itemSize);
    const next = new BufferAttribute(array, old.itemSize, old.normalized);
    if ((old as { isInterleavedBufferAttribute?: boolean }).isInterleavedBufferAttribute) {
      for (let v = 0; v < count; v += 1) for (let k = 0; k < old.itemSize; k += 1) next.setComponent(v, k, old.getComponent(v, k));
    } else {
      array.set(old.array.subarray(0, count * old.itemSize));
    }
    return { name, old, next };
  });
  let next = count;
  /** A new vertex from the weights of old vertices. */
  const blend = (weights: [number, number][]): number => {
    for (const { old, next: attribute } of attributes) {
      for (let k = 0; k < old.itemSize; k += 1) {
        let value = 0;
        for (const [v, w] of weights) value += old.getComponent(v, k) * w;
        attribute.setComponent(next, k, value);
      }
    }
    next += 1;
    return next - 1;
  };
  const position = attributes.find(({ name }) => name === "position")!.next;
  const local = new Vector3();
  const index: number[] = [];
  const groupStarts = geometry.groups.map((group) => group.start);
  const groupEnds = geometry.groups.map((group) => group.start + group.count);
  const map: number[] = [];
  for (let triangle = 0; triangle < Math.floor(corners.length / 3); triangle += 1) {
    map.push(index.length);
    const [a, b, c] = [corners[triangle * 3]!, corners[triangle * 3 + 1]!, corners[triangle * 3 + 2]!];
    const points = split.get(triangle);
    if (!points) {
      index.push(a, b, c);
      continue;
    }
    const ring: number[] = [];
    const ends = [a, b, c];
    for (let edge = 0; edge < 3; edge += 1) {
      const from = ends[edge]!;
      const to = ends[(edge + 1) % 3]!;
      ring.push(from);
      let last = -1;
      for (const junction of points.filter((p) => p.edge === edge).sort((p, q) => p.t - q.t)) {
        if (junction.t - last < 1e-6) continue;
        last = junction.t;
        const v = blend([[from, 1 - junction.t], [to, junction.t]]);
        // The exact position of the touching corner, so both sides snap to the same point.
        local.set(world[junction.vertex * 3]!, world[junction.vertex * 3 + 1]!, world[junction.vertex * 3 + 2]!).applyMatrix4(toLocal);
        position.setXYZ(v, local.x, local.y, local.z);
        ring.push(v);
      }
    }
    const middle = blend([[a, 1 / 3], [b, 1 / 3], [c, 1 / 3]]);
    for (let i = 0; i < ring.length; i += 1) index.push(middle, ring[i]!, ring[(i + 1) % ring.length]!);
  }
  map.push(index.length);
  for (const { name, next: attribute } of attributes) geometry.setAttribute(name, attribute);
  geometry.setIndex(index);
  geometry.groups.forEach((group, i) => {
    const start = map[Math.floor(groupStarts[i]! / 3)] ?? index.length;
    const end = map[Math.min(Math.floor(groupEnds[i]! / 3), map.length - 1)] ?? index.length;
    group.start = start;
    group.count = end - start;
  });
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return index.length / 3 - Math.floor(corners.length / 3);
}
