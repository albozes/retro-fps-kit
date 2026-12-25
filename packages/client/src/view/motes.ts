import { AdditiveBlending, BufferAttribute, BufferGeometry, Matrix4, Points, PointsMaterial, Vector3 } from "three";
import type { Object3D } from "three";
import tuning from "@game/data/view/levelEffects.json" with { type: "json" };
import { random, spotTexture, tierShare, TuningReader } from "./fxShared.ts";

/** One group of motes. The values are in `levelEffects.json`, section `motes`. */
export interface MoteLayer {
  /** Motes on the tier with the most particles. For a shaft: motes in each shaft. */
  count: number;
  /** Meters. */
  size: number;
  color: string;
  /** The highest opacity. */
  alpha: number;
  /** Meters per second, sideways. */
  speed: [number, number];
  /** Meters per second, up (negative: down). */
  rise: [number, number];
  /** The part of the half size at the edge where the motes fade out. */
  edge: number;
  /** Meters from the camera: no mote at the first value, the full mote at the second. */
  near: [number, number];
  minShare: number;
}

export interface MoteTuning {
  camera: MoteLayer & { box: [number, number, number] };
  shaft: MoteLayer & { radius: number; height: number };
  /** Meters and hertz of the slow side-to-side motion. */
  wobble: [number, number];
  /** The lowest brightness part and the hertz of the slow twinkle. */
  twinkle: [number, number];
  seed: number;
}

function layer(reader: TuningReader): MoteLayer {
  return {
    count: Math.round(reader.number("count")),
    size: reader.number("size", 0.001),
    color: reader.color("color"),
    alpha: reader.number("alpha", 0, 1),
    speed: reader.range("speed", 0),
    rise: reader.range("rise"),
    edge: reader.number("edge", 0.01, 1),
    near: reader.range("near", 0),
    minShare: reader.number("minShare", 0, 1),
  };
}

/** Reads and checks the `motes` section. A bad value stops with its path. */
export function readMoteTuning(data: Record<string, unknown>): MoteTuning {
  const motes = new TuningReader("levelEffects.json", data, "").child("motes");
  const camera = motes.child("camera");
  const shaft = motes.child("shaft");
  const twinkle = motes.range("twinkle", 0);
  if (twinkle[0] > 1) throw new Error('levelEffects.json: "motes.twinkle" must start with a part from 0 to 1.');
  return {
    camera: { ...layer(camera), box: camera.size("box") },
    shaft: { ...layer(shaft), radius: shaft.number("radius", 0.01), height: shaft.number("height", 0.01) },
    wobble: motes.range("wobble", 0),
    twinkle,
    seed: motes.number("seed"),
  };
}

/** Puts a value into the span of `size` around `center`. A value that leaves one side comes back at the other side. */
export function wrap(value: number, center: number, size: number): number {
  const low = center - size / 2;
  return low + ((((value - low) % size) + size) % size);
}

/** 1 inside, falls to 0 at the edge. `offset` is from the middle, `half` is the half size, `edge` a part of `half`. */
export function edgeFade(offset: number, half: number, edge: number): number {
  return Math.max(0, Math.min(1, (half - Math.abs(offset)) / (edge * half)));
}

/** 0 at the near distance, 1 at the far distance, smooth between. */
export function nearFade(distance: number, [from, to]: readonly [number, number]): number {
  if (to <= from) return distance >= to ? 1 : 0;
  const t = Math.max(0, Math.min(1, (distance - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/** A light shaft mesh: its object has the property `fx` = "lightshaft". */
export function isLightShaft(object: Object3D): boolean {
  return object.userData.fx === "lightshaft";
}

/**
 * A point in a light shaft, in world space. The shaft hangs down from its origin:
 * `height` m down along its -y, with a round cross section of `radius`.
 * `u` turns around the axis (0 to 1), `r` is the part of the radius, `depth` is meters below the origin.
 */
export function shaftPoint(matrix: Matrix4, u: number, r: number, depth: number, radius: number, out = new Vector3()): Vector3 {
  const angle = u * Math.PI * 2;
  return out.set(Math.cos(angle) * r * radius, -depth, Math.sin(angle) * r * radius).applyMatrix4(matrix);
}

interface Mote {
  /** Camera motes: a position that drifts and wraps. Shaft motes: x = turn (0..1), y = depth (m), z = part of the radius. */
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  phase: number;
  /** For shaft motes: the index of the shaft. */
  shaft: number;
}

function pointsOf(count: number, settings: MoteLayer): { points: Points; geometry: BufferGeometry } {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute("color", new BufferAttribute(new Float32Array(count * 4).fill(1), 4));
  geometry.setDrawRange(0, 0);
  const material = new PointsMaterial({
    size: settings.size,
    map: spotTexture(),
    color: settings.color,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  });
  const points = new Points(geometry, material);
  points.frustumCulled = false;
  points.castShadow = false;
  points.renderOrder = 4;
  return { points, geometry };
}

const point = new Vector3();

/** Dust motes: a few in a box that follows the camera, and more, brighter, in each light shaft. */
export class Motes {
  readonly tuning = readMoteTuning(tuning as unknown as Record<string, unknown>);
  private readonly next = random(this.tuning.seed);
  private readonly air: Mote[] = [];
  private readonly shaftMotes: Mote[] = [];
  private readonly shafts: Matrix4[] = [];
  private airView: { points: Points; geometry: BufferGeometry } | undefined;
  private shaftView: { points: Points; geometry: BufferGeometry } | undefined;
  private time = 0;
  private drawn = 0;

  private readonly parent: Object3D;

  constructor(parent: Object3D) {
    this.parent = parent;
  }

  private velocity(settings: MoteLayer): Pick<Mote, "vx" | "vy" | "vz"> {
    const angle = this.next() * Math.PI * 2;
    const speed = settings.speed[0] + this.next() * (settings.speed[1] - settings.speed[0]);
    return { vx: Math.cos(angle) * speed, vy: settings.rise[0] + this.next() * (settings.rise[1] - settings.rise[0]), vz: Math.sin(angle) * speed };
  }

  /** Starts the motes around the camera. */
  addAir(): void {
    const settings = this.tuning.camera;
    if (this.airView || settings.count === 0) return;
    const [bx, by, bz] = settings.box;
    for (let i = 0; i < settings.count; i += 1) {
      this.air.push({ x: (this.next() - 0.5) * bx, y: (this.next() - 0.5) * by, z: (this.next() - 0.5) * bz, ...this.velocity(settings), phase: this.next() * 100, shaft: -1 });
    }
    this.airView = pointsOf(settings.count, settings);
    this.parent.add(this.airView.points);
  }

  /** Adds motes in a light shaft. Call it after the shaft has its world matrix. */
  addShaft(shaft: Object3D): void {
    const settings = this.tuning.shaft;
    if (settings.count === 0) return;
    this.shafts.push(shaft.matrixWorld.clone());
    const index = this.shafts.length - 1;
    for (let i = 0; i < settings.count; i += 1) {
      const { vy } = this.velocity(settings);
      // The square root spreads the motes evenly over the round cross section.
      this.shaftMotes.push({ x: this.next(), y: this.next() * settings.height, z: Math.sqrt(this.next()), vx: 0, vy, vz: 0, phase: this.next() * 100, shaft: index });
    }
    // Mix the order, so a lower tier (a shorter draw range) keeps motes in each shaft.
    this.shaftMotes.sort((a, b) => a.phase - b.phase);
    this.shaftView?.points.removeFromParent();
    this.shaftView = pointsOf(this.shaftMotes.length, settings);
    this.parent.add(this.shaftView.points);
  }

  get shaftCount(): number {
    return this.shafts.length;
  }

  /** The motes that the last update drew. */
  get count(): number {
    return this.drawn;
  }

  private twinkle(mote: Mote): number {
    const [low, hertz] = this.tuning.twinkle;
    return low + (1 - low) * (0.5 + 0.5 * Math.sin(Math.PI * 2 * hertz * this.time + mote.phase));
  }

  update(seconds: number, camera?: Vector3, maxParticles?: number): void {
    this.time += seconds;
    const [wobble, wobbleHertz] = this.tuning.wobble;
    const wave = (phase: number) => wobble * Math.sin(Math.PI * 2 * wobbleHertz * this.time + phase);
    this.drawn = 0;
    if (this.airView) {
      const settings = this.tuning.camera;
      const [bx, by, bz] = settings.box;
      const center = camera ?? point.set(0, 0, 0);
      const count = Math.round(settings.count * tierShare(maxParticles, settings.minShare));
      const positions = this.airView.geometry.getAttribute("position") as BufferAttribute;
      const colors = this.airView.geometry.getAttribute("color") as BufferAttribute;
      for (let i = 0; i < count; i += 1) {
        const mote = this.air[i]!;
        mote.x += mote.vx * seconds;
        mote.y += mote.vy * seconds;
        mote.z += mote.vz * seconds;
        const x = wrap(mote.x + wave(mote.phase), center.x, bx);
        const y = wrap(mote.y + wave(mote.phase * 1.7), center.y, by);
        const z = wrap(mote.z + wave(mote.phase * 2.3), center.z, bz);
        positions.setXYZ(i, x, y, z);
        const fade =
          edgeFade(x - center.x, bx / 2, settings.edge) *
          edgeFade(y - center.y, by / 2, settings.edge) *
          edgeFade(z - center.z, bz / 2, settings.edge) *
          (camera ? nearFade(Math.hypot(x - center.x, y - center.y, z - center.z), settings.near) : 1);
        colors.setW(i, settings.alpha * fade * this.twinkle(mote));
      }
      positions.needsUpdate = colors.needsUpdate = true;
      this.airView.geometry.setDrawRange(0, count);
      this.drawn += count;
    }
    if (this.shaftView) {
      const settings = this.tuning.shaft;
      const count = Math.round(this.shaftMotes.length * tierShare(maxParticles, settings.minShare));
      const positions = this.shaftView.geometry.getAttribute("position") as BufferAttribute;
      const colors = this.shaftView.geometry.getAttribute("color") as BufferAttribute;
      const half = settings.height / 2;
      for (let i = 0; i < count; i += 1) {
        const mote = this.shaftMotes[i]!;
        mote.y = wrap(mote.y - mote.vy * seconds, half, settings.height);
        // A slow turn around the shaft axis and a small radial wobble keep the motes inside the beam.
        const r = Math.min(1, Math.max(0, mote.z + wave(mote.phase) / settings.radius));
        const turn = mote.x + (wave(mote.phase * 1.3) / (Math.PI * 2 * settings.radius)) * 0.5;
        shaftPoint(this.shafts[mote.shaft]!, turn, r, mote.y, settings.radius, point);
        positions.setXYZ(i, point.x, point.y, point.z);
        const fade =
          edgeFade(mote.y - half, half, settings.edge) *
          (1 - r * r) *
          (camera ? nearFade(point.distanceTo(camera), settings.near) : 1);
        colors.setW(i, settings.alpha * fade * this.twinkle(mote));
      }
      positions.needsUpdate = colors.needsUpdate = true;
      this.shaftView.geometry.setDrawRange(0, count);
      this.drawn += count;
    }
  }
}
