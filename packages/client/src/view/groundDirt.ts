import { BufferAttribute, BufferGeometry, Color, Group, ImageLoader, Mesh, SRGBColorSpace, Texture } from "three";
import type { MeshLambertMaterial } from "three";
import type { Level } from "@kit/sim";
import { dirtStrips as stripsPicture, floorBits as bitsPicture, floorBitsCells as bits } from "@game/data/files.ts";
import data from "@game/data/view/groundDirt.json" with { type: "json" };
import { clientModules } from "../module.ts";
import { hasBand, planGroundDirt } from "./groundDirtPlan.ts";
import type { DirtPiece, DirtPlan, DirtStrip } from "./groundDirtPlan.ts";
import { createMaterial, forgetModelTexture, liftInRetro, useModelTexture } from "./materials.ts";
import { trackLoad } from "./models.ts";

const { rule } = data;
/** The rows of the strip atlas, in pixels: 4 rows of 128, with 4 pixels of edge above and below the picture. */
const ROW = 128;
const EDGE = 4;
const HEIGHT = 512;

/** Triangles with colors, for one draw call. All pieces use the up normal: small parts on the floor get its light. */
class Triangles {
  readonly position: number[] = [];
  readonly uv: number[] = [];
  readonly color: number[] = [];
  readonly index: number[] = [];

  point(x: number, y: number, z: number, u: number, v: number, color: Color, light: number, alpha: number): number {
    this.position.push(x, y, z);
    this.uv.push(u, v);
    this.color.push(color.r * light, color.g * light, color.b * light, alpha);
    return this.position.length / 3 - 1;
  }

  geometry(): BufferGeometry {
    const geometry = new BufferGeometry();
    const normals = new Float32Array(this.position.length);
    for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
    geometry.setAttribute("position", new BufferAttribute(new Float32Array(this.position), 3));
    geometry.setAttribute("normal", new BufferAttribute(normals, 3));
    geometry.setAttribute("uv", new BufferAttribute(new Float32Array(this.uv), 2));
    geometry.setAttribute("color", new BufferAttribute(new Float32Array(this.color), 4));
    geometry.setIndex(this.index);
    geometry.computeBoundingSphere();
    return geometry;
  }
}

/**
 * Quads along the wall with an uneven inner edge. A look with a baseboard gets a first band of full dirt up to it. Both
 * ends fade, except an end in a corner. The wall side is a little darker, as the baked shade there.
 */
function addStrip(to: Triangles, strip: DirtStrip): void {
  const { x, y, z, along, out, length, depth, trim, under, edge, row, u, alpha, ends, light } = strip;
  const color = new Color(strip.tint);
  const low = 1 - (row * ROW + ROW - EDGE) / HEIGHT;
  const high = 1 - (row * ROW + EDGE) / HEIGHT;
  const steps = edge.length - 1;
  // The band shows the dense part of the picture as a mirror image. One stretched line of it gave streaks.
  const back = low + (high - low) * Math.min(0.5, (0.35 * (under + trim)) / Math.max(0.1, depth - trim));
  const bands: (readonly [number, number, number])[] = hasBand(strip) ? [[trim, low, 0.85]] : [];
  const rows = edge.map((wide, i) => {
    const share = i / steps;
    const opacity = alpha * (i === 0 ? ends[0] : i === steps ? ends[1] : 1);
    const at = u[0] + (u[1] - u[0]) * share;
    const [px, pz] = [x + along[0] * length * share, z + along[1] * length * share];
    return ([[-under, hasBand(strip) ? back : low, 0.8], ...bands, [trim + (depth - trim) * wide, high, 1]] as const).map(([away, v, shade]) =>
      to.point(px + out[0] * away, y + rule.stripLift, pz + out[1] * away, at, v, color, shade * light, away < 0 ? 0 : opacity));
  });
  for (let i = 0; i < steps; i += 1) for (let k = 0; k <= bands.length; k += 1) {
    const [a, b, c, d] = [rows[i]![k]!, rows[i]![k + 1]!, rows[i + 1]![k]!, rows[i + 1]![k + 1]!];
    to.index.push(a, c, b, b, c, d);
  }
}

/** The corners of an atlas cell, turned with the piece. */
function pieceFrame({ x, z, yaw }: DirtPiece): (a: number, b: number) => readonly [number, number] {
  const [cos, sin] = [Math.cos(yaw), Math.sin(yaw)];
  return (a, b) => [x + a * cos + b * sin, z - a * sin + b * cos];
}

/** A bent card: a flat middle line, and one or both sides a little up. */
function addSheet(to: Triangles, piece: DirtPiece): void {
  const cell = bits.cells[piece.cell]!;
  const place = pieceFrame(piece);
  const color = new Color("#ffffff");
  const wide = (piece.size / 2) * Math.min(1, cell.aspect);
  const long = (piece.size / 2) * Math.min(1, 1 / cell.aspect);
  const ground = piece.y + rule.pieceLift;
  const light = (0.7 + 0.25 * piece.seed) * piece.light;
  const lines = [-1, 0, 1].map((side) => {
    const up = side === 0 ? 0 : side < 0 ? piece.high : piece.high * piece.seed;
    return [-1, 1].map((end) => {
      const [px, pz] = place(side * wide, end * long);
      return to.point(px, ground + up * (end > 0 ? 1 : 0.4), pz, side === 0 ? (cell.u0 + cell.u1) / 2 : side < 0 ? cell.u0 : cell.u1, end > 0 ? cell.v0 : cell.v1, color, light * (side === 0 ? 0.88 : 1), 1);
    });
  });
  for (let i = 0; i < 2; i += 1) {
    const [a, b] = lines[i] as [number, number];
    const [c, d] = lines[i + 1] as [number, number];
    to.index.push(a, b, c, c, b, d);
  }
}

/** A low stone: four uneven corners on the floor, a smaller top, and the stone picture on all sides. */
function addChip(to: Triangles, piece: DirtPiece): void {
  const cell = bits.cells[piece.cell]!;
  const place = pieceFrame(piece);
  const color = new Color(piece.tint);
  const [cu, cv, ru, rv] = [(cell.u0 + cell.u1) / 2, (cell.v0 + cell.v1) / 2, (cell.u1 - cell.u0) * 0.33, (cell.v1 - cell.v0) * 0.28];
  const base: number[] = [];
  const top: number[] = [];
  for (let i = 0; i < 4; i += 1) {
    const uneven = 0.72 + 0.28 * ((piece.seed * 97 * (i + 1)) % 1);
    const angle = (i / 4) * Math.PI * 2 + piece.seed;
    const [a, b] = [Math.cos(angle) * uneven, Math.sin(angle) * uneven * 0.75];
    const half = piece.size / 2;
    const [bx, bz] = place(a * half, b * half);
    const [tx, tz] = place(a * half * 0.66, b * half * 0.66);
    // Each side has its own light, because all normals point up.
    const light = 0.5 + 0.22 * ((piece.seed * 31 + i * 0.37) % 1);
    base.push(to.point(bx, piece.y, bz, cu + a * ru, cv + b * rv, color, light * 0.8 * piece.light, 1));
    top.push(to.point(tx, piece.y + piece.high * (0.75 + 0.25 * uneven), tz, cu + a * ru * 0.66, cv + b * rv * 0.66, color, (0.72 + 0.2 * piece.seed) * piece.light, 1));
  }
  for (let i = 0; i < 4; i += 1) {
    const k = (i + 1) % 4;
    to.index.push(base[i]!, top[i]!, base[k]!, base[k]!, top[i]!, top[k]!);
  }
  to.index.push(top[0]!, top[2]!, top[1]!, top[0]!, top[3]!, top[2]!);
}

/** The geometry of a plan: the strips and the pieces (tests read it). */
export function groundDirtGeometry({ strips, pieces }: DirtPlan): { strips: BufferGeometry; pieces: BufferGeometry } {
  const flat = new Triangles();
  for (const strip of strips) addStrip(flat, strip);
  const small = new Triangles();
  for (const piece of pieces) (piece.shape === "chip" ? addChip : addSheet)(small, piece);
  return { strips: flat.geometry(), pieces: small.geometry() };
}

/**
 * Dirt at the foot of walls and small debris on the floor of a level (game/data/view/groundDirt.json). View only, two draw calls.
 * Debug flag `dirt=0`: without it (pictures before and after).
 */
export class GroundDirt {
  readonly group = new Group();
  private disposed = false;
  /** The time of the plan and the geometry in milliseconds, and the counts (tests read them). */
  readonly status = { milliseconds: 0, strips: 0, pieces: 0 };

  constructor(level: Level, onError: (message: string) => void) {
    this.group.name = "ground dirt";
    if (new URLSearchParams(location.search).get("dirt") === "0") return;
    // A game without the dirt pictures has clean floors.
    if (!stripsPicture || !bitsPicture) return;
    const start = performance.now();
    const plan = planGroundDirt(level, clientModules().flatMap((module) => module.keepClear?.(level) ?? []));
    const geometry = groundDirtGeometry(plan);
    this.status = { milliseconds: performance.now() - start, strips: plan.strips.length, pieces: plan.pieces.length };
    if (plan.strips.length > 0) {
      const mesh = this.add("decal_dirt_strips", geometry.strips, stripsPicture, { transparent: true, depthWrite: false }, onError);
      // Before the wall decals and effects: it lies lowest of all clear layers.
      mesh.renderOrder = -1;
    }
    if (plan.pieces.length > 0) this.add("floor bits", geometry.pieces, bitsPicture, { alphaTest: 0.4 }, onError);
    (globalThis as { __groundDirt?: () => GroundDirt["status"] }).__groundDirt = () => this.status;
  }

  private add(name: string, geometry: BufferGeometry, picture: string, look: { transparent?: boolean; depthWrite?: boolean; alphaTest?: number }, onError: (message: string) => void): Mesh<BufferGeometry, MeshLambertMaterial> {
    // The level shows only after the picture has loaded (`trackLoad`), so no plain white quads show.
    const map = new Texture();
    map.colorSpace = SRGBColorSpace;
    trackLoad(new ImageLoader().loadAsync(picture)).then(
      (image) => {
        if (this.disposed) return;
        map.image = image;
        useModelTexture(map);
        map.needsUpdate = true;
      },
      () => {
        mesh.visible = false;
        onError("The picture of the dirt on the floor did not load. Reload the page.");
      },
    );
    const material = createMaterial({ map, vertexColors: true, ...look });
    liftInRetro(material);
    const mesh = new Mesh(geometry, material);
    mesh.name = name;
    mesh.receiveShadow = true;
    this.group.add(mesh);
    return mesh;
  }

  dispose(): void {
    this.disposed = true;
    this.group.removeFromParent();
    for (const mesh of this.group.children as Mesh<BufferGeometry, MeshLambertMaterial>[]) {
      mesh.geometry.dispose();
      const { map } = mesh.material;
      if (map) {
        forgetModelTexture(map);
        map.dispose();
      }
      mesh.material.dispose();
    }
  }
}
