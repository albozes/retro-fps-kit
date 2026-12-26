import { AdditiveBlending, BufferGeometry, Color, Float32BufferAttribute, MeshBasicMaterial, NormalBlending, Object3D, PointLight, Vector3 } from "three";
import type { Blending, Scene } from "three";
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
  RotationOverLife,
  SizeOverLife,
  Vector3 as QuarksVector3,
  Vector4,
} from "three.quarks";
import type { Behavior, Particle } from "three.quarks";
import data from "@game/data/view/muzzleFlashes.json" with { type: "json" };
import { ATLAS_COLUMNS, ATLAS_ROWS, flashAtlas } from "./flashAtlas.ts";
import type { AtlasLook } from "./flashAtlas.ts";

type Range = [number, number];
type TileName = keyof typeof data.tiles;

/** One particle layer of a muzzle flash. The values are in `muzzleFlashes.json`. */
export interface FlashLayer {
  /** `billboard` faces the camera. `stretched` stretches along the travel. `cross` is two crossed cards along the barrel. */
  render: "billboard" | "stretched" | "cross";
  /** `flash` follows the style. `spark` adds light. `smoke` covers what is behind it. */
  blend: "flash" | "spark" | "smoke";
  /** Each particle gets a random tile of these. The tiles must be neighbors in the atlas. */
  tiles: TileName[];
  count: Range;
  /** Seconds. */
  life: Range;
  /** Meters at the start. */
  size: Range;
  /** The size over the life: a factor at the start and a factor at the end. The size goes up fast, then slow. */
  grow?: Range;
  /** Meters per second, along the barrel inside the `cone`. */
  speed?: Range;
  /** The half angle of the cone, in degrees. */
  cone?: number;
  /** Meters in front of the muzzle. */
  at?: number;
  /** The length of a `stretched` particle, in sizes. */
  length?: number;
  /** Meters per second squared, down. */
  gravity?: number;
  /** Meters per second squared, up. */
  rise?: number;
  /** The speed falls by this rate each second. */
  drag?: number;
  /** Radians per second. */
  spin?: Range;
  /** False: the sprite does not turn by chance. */
  spinRandom?: boolean;
  /** The particle blinks a few times. */
  twinkle?: boolean;
  /** The color at the start and at the end of the life. */
  color: string;
  fade?: string;
  /** The highest opacity. */
  alpha?: number;
  /** True: the particles stay in the world and do not follow the barrel. */
  world?: boolean;
}

export interface FlashLight {
  color: string;
  /** three.js candela. */
  intensity: number;
  /** Meters. */
  distance: number;
  seconds: number;
}

export interface WeaponFlash {
  light: FlashLight;
  layers: FlashLayer[];
}

export interface FlashStyle {
  atlas: AtlasLook;
  flashBlend: "add" | "normal";
  sizeScale: number;
}

const styles = data.styles as Record<string, FlashStyle>;
const weapons = data.weapons as unknown as Record<string, WeaponFlash>;

/** The flash of a weapon. A weapon without an entry gets the `default` flash. */
export function flashOf(weapon: string): WeaponFlash {
  return weapons[weapon] ?? weapons.default!;
}

/** Slows a particle down. */
class Drag implements Behavior {
  type = "FlashDrag";
  private readonly rate: number;
  constructor(rate: number) {
    this.rate = rate;
  }
  initialize(): void {}
  update(particle: Particle, delta: number): void {
    particle.velocity.multiplyScalar(Math.exp(-this.rate * delta));
  }
  frameUpdate(): void {}
  toJSON(): unknown {
    return { type: this.type, rate: this.rate };
  }
  clone(): Behavior {
    return new Drag(this.rate);
  }
  reset(): void {}
}

/** Two crossed cards from z = 0 to z = 1. The texture runs from the muzzle (u = 0) to the tip (u = 1). */
function crossGeometry(): BufferGeometry {
  const half = 0.28;
  const positions = [
    [-half, 0, 0, half, 0, 0, half, 0, 1, -half, 0, 1],
    [0, -half, 0, 0, half, 0, 0, half, 1, 0, -half, 1],
  ].flat();
  const uvs = [0, 0, 0, 1, 1, 1, 1, 0, 0, 0, 0, 1, 1, 1, 1, 0];
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
  geometry.setAttribute("normal", new Float32BufferAttribute(new Array(24).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  return geometry;
}

const cross = crossGeometry();
const materials = new Map<string, MeshBasicMaterial>();

function material(look: AtlasLook, blending: Blending): MeshBasicMaterial {
  const key = `${look}:${blending}`;
  let found = materials.get(key);
  if (!found) {
    found = new MeshBasicMaterial({ map: flashAtlas(look), blending, transparent: true, depthWrite: false });
    materials.set(key, found);
  }
  return found;
}

function linear(hex: string): QuarksVector3 {
  const color = new Color(hex);
  return new QuarksVector3(color.r, color.g, color.b);
}

function between([a, b]: Range): IntervalValue | ConstantValue {
  return a === b ? new ConstantValue(a) : new IntervalValue(a, b);
}

/** Builds the particle system of one layer. Its emitter points along +z. */
function createSystem(layer: FlashLayer, style: FlashStyle): ParticleSystem {
  const additive = layer.blend === "spark" || (layer.blend === "flash" && style.flashBlend === "add");
  const tiles = layer.tiles.map((name) => data.tiles[name]);
  const first = Math.min(...tiles);
  const last = Math.max(...tiles);
  if (last - first !== tiles.length - 1) throw new Error(`The muzzle flash tiles ${layer.tiles.join(", ")} are not neighbors in the atlas.`);
  const life = Math.max(...layer.life);
  const scale = layer.blend === "flash" ? style.sizeScale : 1;
  const alpha = layer.alpha ?? 1;
  const blink: [number, number][] = [
    [alpha, 0],
    [alpha * 0.15, 0.2],
    [alpha, 0.35],
    [alpha * 0.15, 0.55],
    [alpha * 0.8, 0.7],
    [0, 1],
  ];
  const fade: [number, number][] = layer.blend === "smoke" ? [[alpha, 0], [alpha * 0.6, 0.4], [0, 1]] : [[alpha, 0], [alpha, 0.35], [0, 1]];
  const behaviors: Behavior[] = [
    new ColorOverLife(new Gradient([[linear(layer.color), 0], [linear(layer.fade ?? layer.color), 1]], layer.twinkle ? blink : fade)),
  ];
  if (layer.grow) {
    const [from, to] = layer.grow;
    // Fast at the start, slow at the end: a pop.
    behaviors.push(new SizeOverLife(new PiecewiseBezier([[new Bezier(from, to * 0.9, to, to), 0]])));
  }
  if (layer.gravity) behaviors.push(new ApplyForce(new QuarksVector3(0, -1, 0), new ConstantValue(layer.gravity)));
  if (layer.rise) behaviors.push(new ApplyForce(new QuarksVector3(0, 1, 0), new ConstantValue(layer.rise)));
  if (layer.drag) behaviors.push(new Drag(layer.drag));
  if (layer.spin) behaviors.push(new RotationOverLife(between(layer.spin)));
  const render = { billboard: RenderMode.BillBoard, stretched: RenderMode.StretchedBillBoard, cross: RenderMode.Mesh }[layer.render];
  const system = new ParticleSystem({
    duration: life,
    looping: false,
    autoDestroy: false,
    worldSpace: layer.world ?? layer.blend !== "flash",
    shape: new ConeEmitter({ radius: 0.004, thickness: 1, arc: Math.PI * 2, angle: ((layer.cone ?? 0) * Math.PI) / 180 }),
    startLife: between(layer.life),
    startSpeed: between(layer.speed ?? [0, 0]),
    startSize: between([layer.size[0] * scale, layer.size[1] * scale]),
    startColor: new ConstantColor(new Vector4(1, 1, 1, 1)),
    startRotation: layer.spinRandom === false ? new ConstantValue(0) : new IntervalValue(0, Math.PI * 2),
    startTileIndex: first === last ? new ConstantValue(first) : new IntervalValue(first, last + 0.999),
    uTileCount: ATLAS_COLUMNS,
    vTileCount: ATLAS_ROWS,
    emissionOverTime: new ConstantValue(0),
    emissionBursts: [{ time: 0, count: between(layer.count), cycle: 1, interval: 0, probability: 1 }],
    behaviors,
    renderMode: render,
    rendererEmitterSettings: layer.render === "stretched" ? { speedFactor: 0, lengthFactor: layer.length ?? 2 } : {},
    instancingGeometry: layer.render === "cross" ? cross : undefined,
    material: material(style.atlas, additive ? AdditiveBlending : NormalBlending),
    renderOrder: layer.blend === "smoke" ? 1 : layer.blend === "flash" ? 2 : 3,
  });
  system.emitter.position.z = layer.at ?? 0;
  return system;
}

/** Fires the burst of a system again. Living particles stay. */
function trigger(system: ParticleSystem): void {
  if (system.particleNum === 0) {
    system.restart();
    return;
  }
  system.emissionState.time = 0;
  system.emissionState.burstIndex = 0;
}

interface FlashSet {
  readonly key: string;
  /** A child of the muzzle point. It turns the muzzle direction (-z) to the emitter direction (+z). */
  readonly root: Object3D;
  readonly systems: ParticleSystem[];
  /** The longest life of its particles in seconds, and the seconds since the last shot. */
  readonly life: number;
  age: number;
}

interface LightSlot {
  readonly light: PointLight;
  anchor: Object3D | undefined;
  age: number;
  seconds: number;
  peak: number;
}

const point = new Vector3();

/**
 * Muzzle flashes, sparks and smoke of all weapons, with three.quarks.
 * A flash grows from a muzzle point: an object at the muzzle with -z along the barrel.
 */
export class MuzzleFlashes {
  /** The style name in `muzzleFlashes.json`. The flash lab changes it. */
  style: string = data.style;
  private readonly renderer = new BatchedRenderer();
  private readonly sets = new WeakMap<Object3D, FlashSet>();
  private readonly lights: LightSlot[] = [];
  /** The flashes that burn now. */
  private readonly burning = new Set<FlashSet>();
  private nextLight = 1;

  constructor(scene: Scene) {
    scene.add(this.renderer);
    for (let i = 0; i < data.lights; i += 1) {
      // The lights stay in the scene with zero intensity. A new light would compile all materials again.
      const light = new PointLight("#ffffff", 0, 1, 2);
      scene.add(light);
      this.lights.push({ light, anchor: undefined, age: 0, seconds: 0, peak: 0 });
    }
  }

  /** Shows the flash of a weapon at a muzzle point. `firstPerson`: the flash of the player's own weapon. */
  fire(weapon: string, muzzle: Object3D, firstPerson: boolean): void {
    this.flashLight(this.start(weapon, muzzle, firstPerson).light, muzzle, firstPerson);
  }

  private start(weapon: string, muzzle: Object3D, firstPerson: boolean): WeaponFlash {
    const style = styles[this.style];
    if (!style) throw new Error(`The muzzle flash style "${this.style}" is not in muzzleFlashes.json.`);
    const flash = flashOf(weapon);
    const key = `${weapon}:${this.style}:${firstPerson}`;
    let set = this.sets.get(muzzle);
    if (set?.key !== key) {
      for (const system of set?.systems ?? []) system.dispose();
      set?.root.removeFromParent();
      const root = new Object3D();
      root.rotation.y = Math.PI;
      if (firstPerson) root.scale.setScalar(data.firstPersonScale);
      set = { key, root, systems: flash.layers.map((layer) => createSystem(layer, style)), life: Math.max(...flash.layers.map((layer) => layer.life[1])), age: 0 };
      this.sets.set(muzzle, set);
    }
    if (set.root.parent !== muzzle) muzzle.add(set.root);
    for (const system of set.systems) {
      // three.quarks removes a system when its emitter leaves the scene, for example with a weapon change.
      if (!this.renderer.systemToBatchIndex.has(system)) this.renderer.addSystem(system);
      if (system.emitter.parent !== set.root) set.root.add(system.emitter);
      trigger(system);
    }
    set.age = 0;
    this.burning.add(set);
    return flash;
  }

  /** Shows an effect without its light, for a trail: the lights stay free for the shots. */
  puff(effect: string, at: Object3D): void {
    this.start(effect, at, false);
  }

  private flashLight(data: FlashLight, anchor: Object3D, firstPerson: boolean): void {
    if (this.lights.length === 0) return;
    // The first light is for the own weapon. The others take turns for the other players.
    let slot = this.lights[0]!;
    if (!firstPerson) {
      if (this.lights.length === 1) return;
      slot = this.lights[this.nextLight]!;
      this.nextLight = this.nextLight + 1 < this.lights.length ? this.nextLight + 1 : 1;
    }
    slot.light.color.set(data.color);
    slot.light.distance = data.distance;
    slot.anchor = anchor;
    slot.age = 0;
    slot.seconds = data.seconds;
    slot.peak = data.intensity;
  }

  update(seconds: number): void {
    // The particles read the matrix of their muzzle here, before the frame is drawn. Without this it is the matrix of the
    // last frame, and the flash stands beside a weapon that kicks, walks or turns.
    for (const set of this.burning) {
      set.root.updateWorldMatrix(true, true);
      set.age += seconds;
      if (set.age > set.life) this.burning.delete(set);
    }
    this.renderer.update(seconds);
    for (const slot of this.lights) {
      if (!slot.anchor) continue;
      slot.age += seconds;
      const left = 1 - slot.age / slot.seconds;
      if (left <= 0) {
        slot.light.intensity = 0;
        slot.anchor = undefined;
        continue;
      }
      // The light sits a little in front of the muzzle, so it lights the barrel too.
      slot.anchor.updateWorldMatrix(true, false);
      slot.light.position.copy(slot.anchor.localToWorld(point.set(0, 0, -0.12)));
      slot.light.intensity = slot.peak * left * left;
    }
  }
}
