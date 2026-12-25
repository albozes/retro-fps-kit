import { BoxGeometry, BufferAttribute, Color, DoubleSide, Group, Mesh, MeshLambertMaterial, PlaneGeometry, Vector2, Vector3 } from "three";
import type { BufferGeometry, Material, Object3D } from "three";
import water from "@game/data/view/water.json" with { type: "json" };
import { addVertexSnap, createMaterial } from "./materials.ts";

/** The three water looks. The level file picks one with the material name. */
export type WaterKind = "still" | "flow" | "fall";

const KINDS: readonly WaterKind[] = ["still", "flow", "fall"];

/**
 * The water kind of a level material name, or `undefined` for other materials.
 * `water_still`, `water_flow` and `water_fall` match, also with a Blender number (`.001`) or a theme suffix (`__x`).
 */
export function waterKind(materialName: string): WaterKind | undefined {
  const match = /^water_(still|flow|fall)(?:$|[._])/.exec(materialName);
  return match && KINDS.includes(match[1] as WaterKind) ? (match[1] as WaterKind) : undefined;
}

type WaterLookValues = { deep?: string; shallow?: string; opacity?: number; emissive?: string; emissiveStrength?: number };
type WaterLook = { sky?: boolean } & Partial<Record<WaterKind, WaterLookValues>>;

/**
 * The water look of a material name: the theme suffix (`water_still__cave`) names an entry of water.json `looks`.
 * `undefined` without a suffix or for a suffix with no look.
 */
export function waterLook(materialName: string): WaterLook | undefined {
  const match = /^water_(?:still|flow|fall)(?:\.\d+)?__([a-z0-9]+)/.exec(materialName);
  const looks = (water as unknown as { looks?: Record<string, WaterLook> }).looks ?? {};
  return match && match[1]! in looks ? looks[match[1]!] : undefined;
}

/**
 * The movement of the pattern in UV units per second, from the custom property `flow`. A number moves along the
 * texture height (as the `flow` of `fx_` materials: negative runs down a fall). Two numbers give u and v.
 * Without `flow`, a kind uses its `defaultFlow` (still water only drifts). A bad value throws an error with the name.
 */
export function waterFlow(kind: WaterKind, name: string, flow: unknown): Vector2 {
  if (flow === undefined) return new Vector2(0, kind === "still" ? 0 : water[kind].defaultFlow);
  if (typeof flow === "number" && Number.isFinite(flow)) return new Vector2(0, flow);
  if (Array.isArray(flow) && flow.length === 2 && flow.every((value) => typeof value === "number" && Number.isFinite(value))) {
    return new Vector2(flow[0] as number, flow[1] as number);
  }
  throw new Error(`The water material "${name}" needs a number "flow" or two numbers [u, v].`);
}

/** The time of all water materials, in seconds. One uniform for all, so the update is one write. */
export const waterTime = { value: 0 };

/** Moves the ripples, glints and streaks of all water materials. */
export function stepWater(seconds: number): void {
  // The wrap keeps the float precise. The pattern jumps once each hour.
  waterTime.value = (waterTime.value + seconds) % 3600;
}

const linear = (hex: string) => new Color(hex);

const SHADER_HEAD = /* glsl */ `
uniform float waterTime;
uniform vec2 waterFlow;
uniform vec2 waterDrift;
uniform vec3 waterDeep;
uniform vec3 waterShallow;
uniform vec3 waterEdge;
uniform vec3 waterGlint;
uniform vec4 waterShape;
uniform vec2 waterEdgeRange;
varying vec2 vWaterUv;
float waterHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float waterNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(waterHash(i), waterHash(i + vec2(1.0, 0.0)), f.x), mix(waterHash(i + vec2(0.0, 1.0)), waterHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
`;

/** The color, ripple and alpha of the water. It replaces the texture step of the Lambert shader. */
const SHADER_BODY = /* glsl */ `
vec2 waterUv = vWaterUv + waterFlow * waterTime;
float rippleA = waterNoise(waterUv * waterShape.x + waterDrift * waterTime * waterShape.x);
float rippleB = waterNoise(waterUv * waterShape.x * 2.3 - waterDrift.yx * waterTime * waterShape.x * 1.7 + 5.1);
float ripple = rippleA * 0.6 + rippleB * 0.4;
diffuseColor.rgb = mix(waterDeep, waterShallow, smoothstep(0.25, 0.85, ripple));
#ifdef WATER_FALL
  // Streaks that run with the flow: thin across, long along the fall.
  float streak = waterNoise(vec2(waterUv.x * waterShape.w, waterUv.y * 1.2));
  streak = smoothstep(0.45, 0.85, streak);
  diffuseColor.rgb = mix(diffuseColor.rgb, waterShallow * 1.15, streak);
  diffuseColor.a = mix(diffuseColor.a * 0.55, min(1.0, diffuseColor.a * 1.5), streak);
#endif
float glintA = waterNoise(waterUv * waterShape.y + vec2(waterTime * 0.13, -waterTime * 0.09));
float glintB = waterNoise(waterUv * waterShape.y * 1.37 - vec2(waterTime * 0.07, waterTime * 0.11) + 11.3);
// Both noises must be high at once: small, rare sparkles.
float waterGlintAmount = smoothstep(0.6, 0.88, glintA * glintB) * waterShape.z;
`;

/** The rim near walls: darker baked contact shading in the vertex color means a wall is near. */
const SHADER_EDGE = /* glsl */ `
#ifdef USE_COLOR
  float waterNear = smoothstep(waterEdgeRange.x, waterEdgeRange.y, 1.0 - vColor.r);
  diffuseColor.rgb = mix(diffuseColor.rgb, waterEdge, waterNear);
  diffuseColor.a = mix(diffuseColor.a, 1.0, waterNear * 0.5);
#endif
`;

/**
 * Makes a water material: lit (Lambert), half clear, with a ripple, slow glints and the retro vertex snap.
 * No texture, no extra render pass, so it runs on phones. The glints add light of their own.
 */
export function createWaterMaterial(kind: WaterKind, name: string, flow: unknown, vertexColors = false): MeshLambertMaterial {
  const look = waterLook(name);
  const settings = { ...water[kind], ...(look?.[kind] ?? {}) };
  const material = createMaterial({
    name,
    transparent: true,
    opacity: settings.opacity,
    depthWrite: false,
    side: kind === "fall" ? DoubleSide : undefined,
    vertexColors,
  });
  const uniforms = {
    waterTime,
    waterFlow: { value: waterFlow(kind, name, flow) },
    waterDrift: { value: new Vector2(...(settings.drift as [number, number])) },
    waterDeep: { value: linear(settings.deep) },
    waterShallow: { value: linear(settings.shallow) },
    waterEdge: { value: linear(water.edge.color) },
    waterGlint: { value: linear(settings.glintColor) },
    waterShape: { value: [settings.rippleScale, settings.glintScale, settings.glint, "streaks" in settings ? settings.streaks : 0] },
    waterEdgeRange: { value: new Vector2(water.edge.from, water.edge.to) },
  };
  if (kind === "fall") material.defines = { WATER_FALL: "" };
  const own = look?.[kind];
  if (own?.emissive) {
    material.emissive = linear(own.emissive);
    material.emissiveIntensity = own.emissiveStrength ?? 1;
  }
  // sky false: the water of a cave does not mirror the sky (terrainView.ts skips the sky water).
  material.userData.water = { kind, flow: uniforms.waterFlow.value, sky: look?.sky !== false };
  material.onBeforeCompile = (shader) => {
    addVertexSnap(shader);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = `varying vec2 vWaterUv;\n${shader.vertexShader}`.replace(
      "#include <uv_vertex>",
      "#include <uv_vertex>\nvWaterUv = uv;",
    );
    shader.fragmentShader = `${SHADER_HEAD}${shader.fragmentShader}`
      .replace("#include <map_fragment>", SHADER_BODY)
      .replace("#include <color_fragment>", SHADER_EDGE)
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += waterGlint * waterGlintAmount;");
  };
  material.customProgramCacheKey = () => `water-${kind}`;   // a look changes only uniforms and the emissive color
  return material;
}

/** The foot of a fall: the bottom edge of its world bounding box, from one end to the other. */
export function fallFoot(object: Object3D): [Vector3, Vector3] {
  const mesh = object as Mesh;
  mesh.geometry.computeBoundingBox();
  const box = mesh.geometry.boundingBox!.clone().applyMatrix4(object.matrixWorld);
  const y = box.min.y;
  // The fall is a thin sheet: the foot runs along its longer level side.
  const size = box.getSize(new Vector3());
  const center = box.getCenter(new Vector3());
  return size.x >= size.z
    ? [new Vector3(box.min.x, y, center.z), new Vector3(box.max.x, y, center.z)]
    : [new Vector3(center.x, y, box.min.z), new Vector3(center.x, y, box.max.z)];
}

/** Darkens the vertex color near the rim of a plane, as the baked contact shading of a level does near walls. */
function rimShading(geometry: BufferGeometry, width: number, depth: number): BufferGeometry {
  const position = geometry.getAttribute("position");
  const colors = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i += 1) {
    const rim = Math.min(width / 2 - Math.abs(position.getX(i)), depth / 2 - Math.abs(position.getY(i)));
    const shade = 0.25 + 0.75 * Math.min(1, rim / 0.5);
    colors.set([shade, shade, shade], i * 3);
  }
  geometry.setAttribute("color", new BufferAttribute(colors, 3));
  return geometry;
}

/**
 * A test scene with the three kinds side by side, for the debug flag `water=x,y,z` (a place in meters).
 * A still basin on the left, a channel that flows toward the viewer in the middle, a fall on the right.
 * Look at it from 5 m in front (+z) of the place. It returns the group and the fall meshes for the mist.
 */
export function waterPreview(at: Vector3): { group: Group; falls: Mesh[]; materials: Material[] } {
  const group = new Group();
  group.position.copy(at);
  const stone = createMaterial({ color: "#8a8378" });
  const add = (mesh: Mesh, x: number, y: number, z: number) => {
    mesh.position.set(x, y, z);
    group.add(mesh);
    return mesh;
  };
  // The stone floor and the back wall.
  add(new Mesh(new BoxGeometry(8, 0.4, 5), stone), 0, -0.4, 0);
  add(new Mesh(new BoxGeometry(8, 3.4, 0.4), stone), 0, 1.3, -2.7);
  for (const x of [-1.25, 0.25, 1.15]) add(new Mesh(new BoxGeometry(0.3, 0.6, 5), stone), x, 0.1, 0);
  const still = createWaterMaterial("still", "water_still", undefined, true);
  const flow = createWaterMaterial("flow", "water_flow", -0.5, true);
  const fall = createWaterMaterial("fall", "water_fall", undefined);
  const pool = add(new Mesh(rimShading(new PlaneGeometry(2.6, 5, 8, 14), 2.6, 5), still), -2.6, 0.25, 0);
  const channel = add(new Mesh(rimShading(new PlaneGeometry(1.2, 5, 4, 12), 1.2, 5), flow), -0.5, 0.25, 0);
  pool.rotation.x = channel.rotation.x = -Math.PI / 2;
  const sheet = add(new Mesh(new PlaneGeometry(1.4, 2.8, 2, 6), fall), 2.6, 1.5, -2.45);
  // A basin at the foot of the fall.
  const basin = add(new Mesh(rimShading(new PlaneGeometry(2.4, 2, 6, 6), 2.4, 2), still), 2.6, 0.05, -1.4);
  basin.rotation.x = -Math.PI / 2;
  for (const mesh of [pool, channel, sheet, basin]) mesh.renderOrder = 1;
  group.updateMatrixWorld(true);
  return { group, falls: [sheet], materials: [still, flow, fall] };
}

/** Reads the debug flag `water=x,y,z`. `undefined` without the flag. A bad value throws an error. */
export function waterPreviewPlace(search: string): Vector3 | undefined {
  const value = new URLSearchParams(search).get("water");
  if (value === null) return undefined;
  const numbers = value.split(",").map(Number);
  if (numbers.length !== 3 || numbers.some((n) => !Number.isFinite(n))) {
    throw new Error(`The debug flag "water" needs three numbers x,y,z, not "${value}".`);
  }
  return new Vector3(...(numbers as [number, number, number]));
}
