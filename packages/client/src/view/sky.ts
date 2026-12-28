import { textureUrl } from "../gameFiles.ts";
import {
  BackSide,
  BufferAttribute,
  Color,
  CylinderGeometry,
  EquirectangularReflectionMapping,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  PerspectiveCamera,
  RepeatWrapping,
  SRGBColorSpace,
  Scene,
  TextureLoader,
  Vector3,
} from "three";
import type { Camera, Texture, WebGLRenderer } from "three";
import { boxBounds } from "@kit/sim";
import type { Level } from "@kit/sim";
import { SkyWeatherView } from "./skyWeather.ts";
import type { SkyWeather } from "./skyWeather.ts";
import skyData from "@game/data/view/sky.json" with { type: "json" };


export interface RingSpec {
  name: string;
  image: string;
  radius: number;
  clearance: number;
  tileWidth: number;
  bottom: number;
  top: number;
  /** The compass direction of the middle of one tile, in degrees: 0 is north, 90 is east. Without it, a tile starts in the south. */
  azimuth?: number;
  /** The part of the horizon that the ring covers, in degrees, around `azimuth`. Without it, the ring is closed. */
  arc?: number;
}

/** The light of a level, in the form of `light` in `look.json`. */
export interface SkyLight {
  sky: string;
  ground: string;
  ambient: number;
  sunColor: string;
  sun: number;
  /** The direction to the sun or the moon. */
  sunPosition: [number, number, number];
  /** The center of the area with shadows, in meters. */
  shadowCenter: [number, number, number];
  shadowRadius: number;
  /** More areas with shadows, for a large level. The area nearest to the camera has the shadows. */
  shadowAreas?: { center: [number, number, number]; radius: number }[];
  bounce: { color: string; intensity: number };
}

export interface SkySpec {
  /** The picture of the sky. Without it, the sky is plain and has the color of `fog`. */
  image?: string;
  sunU: number;
  fog: string;
  /** Where the fog starts and ends, as parts of the draw distance. Without it, `fogStartPart` of look.json and 1. */
  fogRange?: [number, number];
  /** The name of the ring that the deep water mirrors. */
  mirrored?: string;
  rings: RingSpec[];
  /** Degrees. `azimuth` 0 is north, 90 is east. */
  moon?: { image: string; azimuth: number; elevation: number; size: number };
  /** A round part of `image` that flows slowly: the clouds of a planet. */
  weather?: SkyWeather;
  light?: SkyLight;
}

const skies = skyData.skies as unknown as Record<string, SkySpec | undefined>;
const MOON_DISTANCE = 600;

export interface RingLayout {
  name: string;
  center: [number, number];
  radius: number;
  repeats: number;
  bottom: number;
  top: number;
  /** The part of the circle, in radians. 2 pi is a closed ring. */
  arc: number;
  /** The turn around the up axis (`rotation.y`), in radians. */
  turn: number;
}

/** The URL of an image under art/textures. An unknown file is an error, not a blank sky. */
export const skyImageUrl = textureUrl;

export function skySpec(name: string = skyData.default): SkySpec {
  const spec = skies[name];
  if (!spec) throw new Error(`The sky "${name}" does not exist in sky.json.`);
  return spec;
}

/** The center and the half diagonal of the level boxes, seen from above (x and z). */
export function levelExtent(level: Pick<Level, "boxes">): { center: [number, number]; radius: number } {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const box of level.boxes) {
    const [west, north, east, south] = boxBounds(box);
    minX = Math.min(minX, west);
    maxX = Math.max(maxX, east);
    minZ = Math.min(minZ, north);
    maxZ = Math.max(maxZ, south);
  }
  return { center: [(minX + maxX) / 2, (minZ + maxZ) / 2], radius: Math.hypot(maxX - minX, maxZ - minZ) / 2 };
}

/**
 * A backdrop ring around the level. The radius is the value of the record, but the ring always stays
 * `clearance` meters outside the level. The tile keeps its width, so the repeats follow the radius.
 */
export function ringLayout(spec: RingSpec, extent: { center: [number, number]; radius: number }): RingLayout {
  const radius = Math.max(spec.radius, extent.radius + spec.clearance);
  const arc = ((spec.arc ?? 360) * Math.PI) / 180;
  const repeats = Math.max(1, Math.round((arc * radius) / spec.tileWidth));
  // The cylinder starts in the south (+z) and runs to the east. An open ring puts its own middle at `azimuth`,
  // a closed ring puts the middle of its first tile there.
  const middle = spec.arc === undefined ? arc / repeats / 2 : arc / 2;
  const turn = spec.azimuth === undefined ? 0 : Math.PI - (spec.azimuth * Math.PI) / 180 - middle;
  return { name: spec.name, center: extent.center, radius, repeats, bottom: spec.bottom, top: spec.top, arc, turn };
}

/**
 * The turn of the sky around the up axis (radians, three.js `backgroundRotation.y`) that puts the
 * painted sun glow at `sunU` in the direction of the real-time sun. three.js looks up the sky image
 * with u = atan2(z, x) / 2 pi + 0.5 of the view direction. It turns the view direction by the
 * inverse of `backgroundRotation` (WebGLBackground.js), and that inverse turn by t raises atan2 by t.
 */
export function skyTurn(sunU: number, sunPosition: readonly [number, number, number]): number {
  const sun = Math.atan2(sunPosition[2], sunPosition[0]);
  const glow = (sunU - 0.5) * 2 * Math.PI;
  return glow - sun;
}

/** The part of an open ring that fades out at each end. */
const END_FADE = 0.12;

/** Vertex colors that fade the two ends of an open ring, so the far town does not stop with a straight cut. */
export function fadeEnds(geometry: CylinderGeometry): void {
  const uv = geometry.attributes.uv!;
  const colors = new Float32Array(uv.count * 4).fill(1);
  for (let i = 0; i < uv.count; i += 1) {
    const u = uv.getX(i);
    colors[i * 4 + 3] = Math.min(1, Math.max(0, Math.min(u, 1 - u) / END_FADE));
  }
  geometry.setAttribute("color", new BufferAttribute(colors, 4));
}

export interface SkyStatus {
  name: string;
  /** Images that loaded, of all images (the sky and each ring). */
  loaded: number;
  images: number;
  /** Images that did not load. The level shows without them (GameView.prepare). */
  failed: number;
  turn: number;
  rings: RingLayout[];
}

/**
 * The sky and the backdrop rings. They draw in their own pass before the level, with a camera that
 * sees farther than the draw distance. The level fog does not touch them.
 */
export class SkyView {
  /** The painted sky, when it has loaded. A level with a plain sky color does not show it. */
  private painted: Texture | undefined;
  private plain: string | undefined;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(56, 1, 1, 1000);
  private spec: SkySpec;
  private state: SkyStatus;
  private readonly sunPosition: readonly [number, number, number];
  private moon: Mesh | undefined;
  /** From the camera to the moon. */
  private readonly moonOffset = new Vector3();
  private readonly onError: (message: string) => void;
  private rings: Mesh[] = [];
  private weather: SkyWeatherView | undefined;

  constructor(sunPosition: readonly [number, number, number], onError: (message: string) => void, name: string = skyData.default) {
    this.onError = onError;
    this.sunPosition = sunPosition;
    this.spec = skySpec(name);
    this.state = this.start(name);
  }

  /** Starts to load the sky `name`. The old sky stays until the new one has loaded. */
  private start(name: string): SkyStatus {
    const spec = (this.spec = skySpec(name));
    const turn = skyTurn(spec.sunU, spec.light?.sunPosition ?? this.sunPosition);
    this.state = { name, loaded: 0, images: (spec.image ? 1 : 0) + spec.rings.length + (spec.moon ? 1 : 0), failed: 0, turn, rings: [] };
    this.painted = undefined;
    this.weather?.mesh.removeFromParent();
    this.weather?.dispose();
    this.weather = undefined;
    if (spec.image) this.load(spec.image, (texture) => {
      texture.mapping = EquirectangularReflectionMapping;
      this.painted = texture;
      this.scene.backgroundRotation.set(0, turn, 0);
      if (spec.weather) {
        this.weather = new SkyWeatherView(spec.weather, texture, turn);
        this.scene.add(this.weather.mesh);
      }
      this.showBackground();
    });
    // A plain sky has nothing to wait for.
    if (!spec.image) this.showBackground();
    this.showMoon();
    return this.state;
  }

  private showMoon(): void {
    if (this.moon) {
      this.scene.remove(this.moon);
      this.moon.geometry.dispose();
      (this.moon.material as MeshBasicMaterial).dispose();
      this.moon = undefined;
    }
    const { moon } = this.spec;
    if (!moon) return;
    const rad = Math.PI / 180;
    const width = 2 * MOON_DISTANCE * Math.tan((moon.size / 2) * rad);
    const material = new MeshBasicMaterial({ transparent: true, depthWrite: false, fog: false });
    this.load(moon.image, (texture) => {
      material.map = texture;
      material.needsUpdate = true;
    });
    this.moon = new Mesh(new PlaneGeometry(width, width), material);
    const flat = Math.cos(moon.elevation * rad) * MOON_DISTANCE;
    this.moonOffset.set(Math.sin(moon.azimuth * rad) * flat, Math.sin(moon.elevation * rad) * MOON_DISTANCE, -Math.cos(moon.azimuth * rad) * flat);
    this.moon.position.copy(this.moonOffset);
    this.moon.lookAt(0, 0, 0);
    // Behind the rings: the city covers a low moon.
    this.moon.renderOrder = -1;
    this.moon.name = "sky_moon";
    this.scene.add(this.moon);
  }

  /** The light that belongs to the sky, or `undefined` for the light of `look.json`. */
  get light(): SkyLight | undefined {
    return this.plain ? undefined : this.spec.light;
  }

  /** The fog has the color of the sky near the horizon, so far walls fade into it. */
  get fog(): string {
    return this.plain ?? this.spec.fog;
  }

  get fogRange(): [number, number] | undefined {
    return this.plain ? undefined : this.spec.fogRange;
  }

  /** The direction to the moon, or `undefined` for a sky without a moon. */
  get moonDirection(): Vector3 | undefined {
    return this.moon && !this.plain ? this.moonOffset.clone().normalize() : undefined;
  }

  /** The ring that the deep water mirrors, after its picture has loaded. */
  get mirroredRing(): { layout: RingLayout; texture: Texture } | undefined {
    const index = this.plain ? -1 : this.state.rings.findIndex(({ name }) => name === this.spec.mirrored);
    const texture = (this.rings[index]?.material as MeshBasicMaterial | undefined)?.map;
    return texture ? { layout: this.state.rings[index]!, texture } : undefined;
  }

  private showBackground(): void {
    this.scene.background = this.plain ? new Color(this.plain) : (this.painted ?? (this.spec.image ? null : new Color(this.spec.fog)));
  }

  get status(): SkyStatus {
    return { ...this.state, rings: this.state.rings.map((ring) => ({ ...ring })) };
  }

  /** Puts the rings around a level. A grey level has a plain sky color and no rings. */
  setLevel(level: Pick<Level, "boxes" | "skyColor" | "sky">): void {
    this.plain = level.skyColor;
    const name = level.sky ?? skyData.default;
    if (name !== this.state.name) this.start(name);
    this.showBackground();
    for (const ring of this.rings) {
      this.scene.remove(ring);
      ring.geometry.dispose();
      (ring.material as MeshBasicMaterial).dispose();
    }
    const extent = levelExtent(level);
    // The far ring draws first. The nearer ring covers it.
    const specs = (this.plain ? [] : [...this.spec.rings]).sort((a, b) => b.radius - a.radius);
    // A plain sky (`skyColor`) loads no ring images. Without this count, its level never stops loading.
    this.state.images = (this.spec.image ? 1 : 0) + specs.length + (this.spec.moon ? 1 : 0);
    this.state.rings = specs.map((spec) => ringLayout(spec, extent));
    this.rings = this.state.rings.map((layout, order) => {
      const material = new MeshBasicMaterial({ side: BackSide, transparent: true, depthWrite: false, fog: false });
      const spec = specs[order]!;
      this.load(spec.image, (texture) => {
        texture.wrapS = RepeatWrapping;
        // Seen from inside, the cylinder runs its u to the left. A negative repeat turns the image the right way.
        texture.repeat.set(-layout.repeats, 1);
        material.map = texture;
        material.needsUpdate = true;
      });
      const height = layout.top - layout.bottom;
      const geometry = new CylinderGeometry(layout.radius, layout.radius, height, 64, 1, true, 0, layout.arc);
      if (spec.arc !== undefined) {
        fadeEnds(geometry);
        material.vertexColors = true;
      }
      const mesh = new Mesh(geometry, material);
      mesh.position.set(layout.center[0], layout.bottom + height / 2, layout.center[1]);
      mesh.rotation.y = layout.turn;
      mesh.renderOrder = order;
      mesh.name = `sky_ring_${layout.name}`;
      this.scene.add(mesh);
      return mesh;
    });
  }

  /** Draws the sky with the view of `camera`. The caller clears the depth before the level. */
  render(renderer: WebGLRenderer, camera: Camera & { fov: number; aspect: number }): void {
    const own = this.camera;
    own.position.copy(camera.position);
    // The moon is so far away that it follows the player.
    if (this.moon) {
      this.moon.visible = !this.plain;
      this.moon.position.copy(camera.position).add(this.moonOffset);
    }
    if (this.weather) {
      this.weather.mesh.visible = !this.plain;
      this.weather.update(performance.now() / 1000);
    }
    own.quaternion.copy(camera.quaternion);
    if (own.fov !== camera.fov || own.aspect !== camera.aspect) {
      own.fov = camera.fov;
      own.aspect = camera.aspect;
      own.updateProjectionMatrix();
    }
    // three.js draws a plain color only as a clear.
    const { autoClear } = renderer;
    renderer.autoClear = this.scene.background instanceof Color;
    renderer.render(this.scene, own);
    renderer.autoClear = autoClear;
  }

  private load(file: string, use: (texture: Texture) => void): void {
    const { state } = this;
    let url: string;
    try {
      url = skyImageUrl(file);
    } catch (error) {
      state.failed += 1;
      this.onError(error instanceof Error ? error.message : String(error));
      return;
    }
    new TextureLoader().load(
      url,
      (texture) => {
        if (state !== this.state) return texture.dispose(); // The level changed its sky in the meantime.
        texture.colorSpace = SRGBColorSpace;
        use(texture);
        state.loaded += 1;
      },
      undefined,
      () => {
        state.failed += 1;
        this.onError(`The sky image "${file}" did not load.`);
      },
    );
  }
}
