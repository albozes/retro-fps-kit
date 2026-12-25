import { AdditiveBlending, Color, MeshBasicMaterial, SRGBColorSpace, TextureLoader } from "three";
import type { Color as LightColor, Mesh, MeshLambertMaterial, Object3D, PointLight, Vector3 } from "three";
import {
  ApplyForce,
  BatchedRenderer,
  Bezier,
  ColorOverLife,
  ConeEmitter,
  ConstantColor,
  ConstantValue,
  Gradient,
  IntervalValue,
  ParticleSystem,
  PiecewiseBezier,
  RenderMode,
  SizeOverLife,
  Vector3 as QuarksVector3,
  Vector4,
} from "three.quarks";
import { fireSheet } from "@game/data/files.ts";
import tuning from "@game/data/view/levelEffects.json" with { type: "json" };
import { spotTexture, tierShare, TuningReader } from "./fxShared.ts";

/** One particle layer of a fire. The values are in `levelEffects.json`, section `fire`. */
export interface FireLayer {
  /** Particles per second on the tier with the most particles. */
  rate: number;
  life: [number, number];
  /** Meters per second, up inside the cone. */
  speed: [number, number];
  /** Meters. */
  size: [number, number];
  /** The size at the end of the life, as a part of the start size. */
  shrink: number;
  /** Meters. The particles start in a disc of this radius. */
  radius: number;
  /** The half angle of the cone, in degrees. */
  cone: number;
  /** Meters per second squared, up. */
  rise: number;
  color: string;
  fade: string;
  alpha: number;
}

export interface FireTuning {
  flames: FireLayer;
  embers: FireLayer;
  minShare: number;
  light: { depth: number; waves: [number, number][]; noise: [number, number][] };
  bulb: BulbTuning;
}

/** An electric lamp with a loose contact. Seconds. */
export interface BulbTuning {
  /** One burst of dips can come in each window of this length. */
  window: number;
  chance: number;
  /** The most dips of one burst, the time from dip to dip, and the length of one dip. */
  dips: number;
  gap: number;
  dip: number;
  /** The small steady tremble between the bursts, as a part of the brightness. */
  tremble: number;
}

function layer(reader: TuningReader, shrink: boolean): FireLayer {
  return {
    rate: reader.number("rate"),
    life: reader.range("life", 0.01),
    speed: reader.range("speed", 0),
    size: reader.range("size", 0.001),
    shrink: shrink ? reader.number("shrink", 0, 1) : 1,
    radius: reader.number("radius"),
    cone: reader.number("cone", 0, 90),
    rise: reader.number("rise"),
    color: reader.color("color"),
    fade: reader.color("fade"),
    alpha: reader.number("alpha", 0, 1),
  };
}

/** Reads and checks the `fire` section. A bad value stops with its path. */
export function readFireTuning(data: Record<string, unknown>): FireTuning {
  const fire = new TuningReader("levelEffects.json", data, "").child("fire");
  const light = fire.child("light");
  const bulb = fire.child("bulb");
  return {
    flames: layer(fire.child("flames"), true),
    embers: layer(fire.child("embers"), false),
    minShare: fire.number("minShare", 0, 1),
    light: { depth: light.number("depth", 0, 1), waves: light.waves("waves"), noise: light.waves("noise") },
    bulb: {
      window: bulb.number("window", 0.1),
      chance: bulb.number("chance", 0, 1),
      dips: bulb.number("dips", 1),
      // Never more than three flashes in one second: faster flashes can harm players with epilepsy.
      gap: bulb.number("gap", 0.34),
      dip: bulb.number("dip", 0.01),
      tremble: bulb.number("tremble", 0, 1),
    },
  };
}

/** A whole-number hash to 0..1, for the smooth random steps of the flicker. */
function hash(index: number, seed: number): number {
  let h = Math.imul(index ^ Math.imul(seed, 0x9e3779b1), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/**
 * The flicker of a fire light at a time: a smooth random value from -1 to 1.
 * It adds sine waves with a phase for each seed and smooth random steps (value noise).
 */
export function flickerWave(time: number, seed: number, light: FireTuning["light"]): number {
  let sum = 0;
  let total = 0;
  light.waves.forEach(([hertz, weight], i) => {
    const phase = hash(i + 1, seed) * Math.PI * 2;
    sum += weight * Math.sin(Math.PI * 2 * hertz * time + phase);
    total += weight;
  });
  light.noise.forEach(([hertz, weight], i) => {
    const t = time * hertz;
    const step = Math.floor(t);
    const f = t - step;
    const smooth = f * f * (3 - 2 * f);
    const a = hash(step, seed + 7 * (i + 1)) * 2 - 1;
    const b = hash(step + 1, seed + 7 * (i + 1)) * 2 - 1;
    sum += weight * (a + (b - a) * smooth);
    total += weight;
  });
  return total > 0 ? sum / total : 0;
}

/** The intensity factor of a light with the `flicker` value of its `LIGHT_` empty (0 to 1). */
export function flickerFactor(time: number, seed: number, flicker: number, light: FireTuning["light"]): number {
  return Math.max(0, 1 + light.depth * flicker * flickerWave(time, seed, light));
}

/** The brightness (0 to 1) of a lamp with a loose contact: steady, then a few short dips. `loose` (0 to 1) is the depth of a dip. */
export function bulbFactor(time: number, seed: number, loose: number, bulb: BulbTuning): number {
  const index = Math.floor(time / bulb.window);
  let dark = bulb.tremble * hash(Math.floor(time * 12), seed + 3);
  if (hash(index, seed) < bulb.chance) {
    const count = 1 + Math.floor(hash(index, seed + 1) * bulb.dips);
    // The burst ends before its window ends, with one gap free, so two bursts never touch.
    const start = hash(index, seed + 2) * Math.max(0, bulb.window - (count + 1) * bulb.gap);
    const at = time - index * bulb.window - start;
    const k = Math.floor(at / bulb.gap);
    if (at >= 0 && k < count) {
      const into = (at - k * bulb.gap) / bulb.dip;
      // It goes out at once and glows up again.
      if (into < 1) dark = Math.max(dark, (0.6 + 0.4 * hash(index * 8 + k, seed + 4)) * (1 - into ** 3));
    }
  }
  return 1 - loose * dark;
}

function linear(hex: string): QuarksVector3 {
  const color = new Color(hex);
  return new QuarksVector3(color.r, color.g, color.b);
}

let flameMaterial: MeshBasicMaterial | undefined;
let emberMaterial: MeshBasicMaterial | undefined;

/** The fire sheet (2 x 2 tiles on black) and the soft spot for the embers. Additive, so black adds nothing. */
function materials(): { flames: MeshBasicMaterial; embers: MeshBasicMaterial } {
  if (!flameMaterial || !emberMaterial) {
    if (!fireSheet) throw new Error("A level has fire, but game/data/files.ts has no fireSheet.");
    const sheet = new TextureLoader().load(fireSheet);
    sheet.colorSpace = SRGBColorSpace;
    flameMaterial = new MeshBasicMaterial({ map: sheet, blending: AdditiveBlending, transparent: true, depthWrite: false });
    emberMaterial = new MeshBasicMaterial({ map: spotTexture(), blending: AdditiveBlending, transparent: true, depthWrite: false });
  }
  return { flames: flameMaterial, embers: emberMaterial };
}

function system(settings: FireLayer, material: MeshBasicMaterial, flames: boolean): ParticleSystem {
  const { alpha } = settings;
  const fade: [number, number][] = flames
    ? [[0, 0], [alpha, 0.12], [alpha * 0.75, 0.55], [0, 1]]
    : [[alpha, 0], [alpha, 0.6], [0, 1]];
  const end = settings.shrink;
  return new ParticleSystem({
    duration: 1,
    looping: true,
    prewarm: true,
    worldSpace: true,
    shape: new ConeEmitter({ radius: Math.max(0.001, settings.radius), thickness: 1, arc: Math.PI * 2, angle: (settings.cone * Math.PI) / 180 }),
    startLife: new IntervalValue(...settings.life),
    startSpeed: new IntervalValue(...settings.speed),
    startSize: new IntervalValue(...settings.size),
    startColor: new ConstantColor(new Vector4(1, 1, 1, 1)),
    startRotation: new IntervalValue(0, Math.PI * 2),
    // Each flame gets a random tile of the 2 x 2 sheet.
    startTileIndex: flames ? new IntervalValue(0, 3.999) : new ConstantValue(0),
    uTileCount: flames ? 2 : 1,
    vTileCount: flames ? 2 : 1,
    emissionOverTime: new ConstantValue(settings.rate),
    behaviors: [
      new ColorOverLife(new Gradient([[linear(settings.color), 0], [linear(settings.fade), 1]], fade)),
      new SizeOverLife(new PiecewiseBezier([[new Bezier(1, 1 - (1 - end) * 0.2, end + (1 - end) * 0.3, end), 0]])),
      new ApplyForce(new QuarksVector3(0, 1, 0), new ConstantValue(settings.rise)),
    ],
    renderMode: RenderMode.BillBoard,
    material,
    renderOrder: flames ? 2 : 3,
  });
}

interface FlickerLight {
  readonly light: PointLight;
  readonly base: number;
  readonly flicker: number;
  readonly seed: number;
}

interface Bulb {
  readonly light: PointLight;
  readonly base: number;
  readonly loose: number;
  readonly seed: number;
  /** The glowing materials beside the light (bulb, inside of the shade). Found at the first picture. */
  glows?: { readonly emissive: LightColor; readonly base: LightColor }[];
}

/** The glowing materials of the meshes that hang beside a `LIGHT_` empty below the same `SWING_` empty. */
function glowsBeside(light: PointLight): { emissive: LightColor; base: LightColor }[] {
  const holder = light.parent?.parent;
  if (!holder?.name.startsWith("SWING_")) return [];
  const found = new Set<LightColor>();
  holder.traverse((object) => {
    const material = (object as Mesh).material;
    for (const one of material ? [material].flat() : []) {
      const { emissive } = one as MeshLambertMaterial;
      if (emissive && emissive.r + emissive.g + emissive.b > 0) found.add(emissive);
    }
  });
  return [...found].map((emissive) => ({ emissive, base: emissive.clone() }));
}

/** The fires of a level (three.quarks) and the flicker of the level lights. */
export class Fires {
  private readonly tuning = readFireTuning(tuning as unknown as Record<string, unknown>);
  private renderer: BatchedRenderer | undefined;
  private readonly systems: { system: ParticleSystem; rate: number }[] = [];
  private readonly lights: FlickerLight[] = [];
  private readonly bulbs: Bulb[] = [];
  private time = 0;
  private share = 1;
  private fires = 0;

  private readonly parent: Object3D;

  constructor(parent: Object3D) {
    this.parent = parent;
  }

  /** Adds a fire at a world position. The flames rise along world +y. */
  addFire(at: Vector3): void {
    if (!this.renderer) {
      this.renderer = new BatchedRenderer();
      this.parent.add(this.renderer);
    }
    const { flames, embers } = materials();
    for (const [settings, material, isFlame] of [
      [this.tuning.flames, flames, true],
      [this.tuning.embers, embers, false],
    ] as const) {
      if (settings.rate <= 0) continue;
      const particles = system(settings, material, isFlame);
      // The emitter sends along its +z. This turn points +z up.
      particles.emitter.rotation.x = -Math.PI / 2;
      particles.emitter.position.copy(at);
      this.parent.add(particles.emitter);
      this.renderer.addSystem(particles);
      this.systems.push({ system: particles, rate: settings.rate });
    }
    this.fires += 1;
  }

  /** Makes a level light flicker. A light with flicker 0 stays steady. */
  addLight(light: PointLight, flicker: number): void {
    if (flicker <= 0) return;
    this.lights.push({ light, base: light.intensity, flicker, seed: this.lights.length * 31 + 5 });
  }

  /** Gives a level light a loose contact. 0 stays steady, 1 goes out in a dip. */
  addBulb(light: PointLight, loose: number): void {
    if (loose <= 0) return;
    this.bulbs.push({ light, base: light.intensity, loose, seed: this.bulbs.length * 31 + 11 });
  }

  get fireCount(): number {
    return this.fires;
  }

  get flickerCount(): number {
    return this.lights.length + this.bulbs.length;
  }

  update(seconds: number, maxParticles?: number): void {
    this.time += seconds;
    const share = tierShare(maxParticles, this.tuning.minShare);
    if (share !== this.share) {
      this.share = share;
      for (const { system, rate } of this.systems) system.emissionOverTime = new ConstantValue(rate * share);
    }
    this.renderer?.update(seconds);
    for (const { light, base, flicker, seed } of this.lights) {
      light.intensity = base * flickerFactor(this.time, seed, flicker, this.tuning.light);
    }
    for (const bulb of this.bulbs) {
      const bright = bulbFactor(this.time, bulb.seed, bulb.loose, this.tuning.bulb);
      bulb.light.intensity = bulb.base * bright;
      bulb.glows ??= glowsBeside(bulb.light);
      for (const { emissive, base } of bulb.glows) emissive.copy(base).multiplyScalar(bright);
    }
  }
}
