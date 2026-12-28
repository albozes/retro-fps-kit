import { BackSide, DoubleSide, FrontSide, LinearFilter, LinearMipmapLinearFilter, MeshLambertMaterial, NearestFilter, RepeatWrapping, ShaderChunk, SRGBColorSpace, TextureLoader, Vector2 } from "three";
import type { Material, MeshLambertMaterialParameters, Texture, WebGLProgramParametersWithUniforms } from "three";
import quality from "../data/quality.json" with { type: "json" };
import { LIFT_ATTRIBUTE } from "./layers.ts";

/** Vertices jump between these positions in retro mode. Zero turns the effect off. */
const snapGrids = {
  world: { value: new Vector2(), pixels: quality.retro.vertexSnapPixels },
  weapon: { value: new Vector2(), pixels: quality.retro.weaponSnapPixels },
};
const textures = new Set<Texture>();
/** Decals and effect strips that get a depth bias in retro mode (`liftInRetro`). */
const lifted = new Set<Material>();
/**
 * The depth bias of a decal in retro mode, in steps of the depth slope of the surface. The snap moves the decal and the
 * surface behind it by up to half a grid cell on each axis each, so their depth can differ by the slope over a full cell
 * on both axes: 2 x `vertexSnapPixels`. Rounded up.
 */
const LIFT = -Math.ceil(2 * quality.retro.vertexSnapPixels);
/** Level surfaces that draw their back side too in retro mode (`fillSeamsInRetro`). */
const solids = new Set<MeshLambertMaterial>();
/** Surfaces of object models. Only a headset draws their back side. */
const objects = new Set<MeshLambertMaterial>();
let retroOn = false;
let headsetOn = false;

/** The light code of three.js, with no shadow on a back side. The inside of a closed wall is always in its own shadow. */
const BACK_SIDE_LIGHT = ShaderChunk.lights_fragment_begin.replaceAll("receiveShadow ) ?", "receiveShadow && gl_FrontFacing ) ?");
if (BACK_SIDE_LIGHT === ShaderChunk.lights_fragment_begin) throw new Error("The three.js light code changed. Update BACK_SIDE_LIGHT in materials.ts.");

/**
 * Retro depth (the define RETRO_DEPTH, on for the level surfaces of `fillSeamsInRetro` in retro mode). The snap moves the
 * depth of each face, so two faces at one place fight. Each fragment gets a depth bias in steps:
 * - A back side goes 1 step back. The front side of the face it lies on always wins (walls and floors back to back).
 * - A face on a layer (`retroLift`, see view/layers.ts) goes 1 step forward for each layer (window bars, letters, carpets).
 * A step is the depth change of the face over `LIFT` render pixels (as the polygon offset of the decals), but at most the
 * depth of `LAYER_STEP` meters along the face normal. At a flat view angle, 4 pixels are 5 to 10 cm, and a lifted window
 * pane jumped over the bars 4 cm in front of it. The shader gets the depth per meter from the screen
 * derivatives: window depth per view depth, and view depth per meter along the normal.
 */
const LAYER_STEP = 0.01;
const RETRO_DEPTH_VERTEX_HEAD = `#ifdef RETRO_DEPTH
attribute float ${LIFT_ATTRIBUTE};
varying float vRetroLift;
#endif
`;
const RETRO_DEPTH_VERTEX = `#ifdef RETRO_DEPTH
vRetroLift = ${LIFT_ATTRIBUTE};
#endif`;
const RETRO_DEPTH_FRAGMENT_HEAD = `#ifdef RETRO_DEPTH
varying float vRetroLift;
#endif
`;
const RETRO_DEPTH_FRAGMENT = `#ifdef RETRO_DEPTH
vec3 retroPoint = -vViewPosition;
vec3 retroNormal = normalize(cross(dFdx(retroPoint), dFdy(retroPoint)));
float retroViewSlope = fwidth(retroPoint.z);
float retroWindowPerView = retroViewSlope > 0.0 ? fwidth(gl_FragCoord.z) / retroViewSlope : 0.0;
float retroViewPerMeter = abs(retroPoint.z) / max(abs(dot(retroNormal, retroPoint)), 1e-6);
float retroStep = min(${(-LIFT).toFixed(1)} * fwidth(gl_FragCoord.z), retroWindowPerView * retroViewPerMeter * ${LAYER_STEP.toFixed(3)}) + ${(-LIFT / 16777216).toExponential(3)};
gl_FragDepth = clamp(gl_FragCoord.z + (gl_FrontFacing ? -vRetroLift : 1.0) * retroStep, 0.0, 1.0);
#endif`;

/**
 * In a headset, a back side goes 5 mm back, so the front side of a face at the same place always wins (walls back to back).
 * It moves the vertex, not the fragment as RETRO_DEPTH does: a fragment depth is slow on the chip of a headset.
 */
const BACK_BEHIND_VERTEX = `#ifdef BACK_BEHIND
if (dot(transformedNormal, mvPosition.xyz) > 0.0) {
  vec4 behind = projectionMatrix * vec4(mvPosition.xyz * (1.0 + 0.005 / max(length(mvPosition.xyz), 0.05)), 1.0);
  gl_Position.z = behind.z / behind.w * gl_Position.w;
}
#endif`;

/** Creates a lit material that supports retro mode. All visible objects in the game use it. */
export function createMaterial(
  parameters: MeshLambertMaterialParameters,
  snap: keyof typeof snapGrids = "world",
): MeshLambertMaterial {
  const material = new MeshLambertMaterial(parameters);
  material.onBeforeCompile = (shader) => {
    addVertexSnap(shader, snap);
    shader.vertexShader = `${RETRO_DEPTH_VERTEX_HEAD}${shader.vertexShader}`.replace("#include <project_vertex>", `#include <project_vertex>\n${RETRO_DEPTH_VERTEX}\n${BACK_BEHIND_VERTEX}`);
    shader.fragmentShader = `${RETRO_DEPTH_FRAGMENT_HEAD}${shader.fragmentShader}`
      .replace("#include <lights_fragment_begin>", BACK_SIDE_LIGHT)
      .replace("#include <dithering_fragment>", `#include <dithering_fragment>\n${RETRO_DEPTH_FRAGMENT}`);
  };
  // Materials with the same code share one shader program.
  material.customProgramCacheKey = () => "vertexSnap";
  return material;
}

/**
 * Moves the vertex to the snap grid on the screen. x and y change, the depth stays. Vertices at one point stay at one
 * point on the screen, so faces that meet keep a clean edge. A depth from the surface plane (2026-12-17 morning) fixed the
 * decals but moved the line where two faces meet, and the side of the next box came through in dashes along each edge.
 * The decals get a depth bias in retro mode instead (`liftInRetro`).
 */
const SNAP_VERTEX = /* glsl */ `
if (snapGrid.x > 0.0 && gl_Position.w > 0.0) {
  gl_Position.xy = floor(gl_Position.xy / gl_Position.w * snapGrid + 0.5) / snapGrid * gl_Position.w;
}`;

/** Adds the retro vertex snap to the vertex shader of a material. Materials with their own shader code use it too. */
export function addVertexSnap(shader: WebGLProgramParametersWithUniforms, snap: keyof typeof snapGrids = "world"): void {
  shader.uniforms.snapGrid = snapGrids[snap];
  shader.vertexShader = `uniform vec2 snapGrid;\n${shader.vertexShader}`.replace("#include <project_vertex>", `#include <project_vertex>\n${SNAP_VERTEX}`);
}

function setFilters(texture: Texture): void {
  texture.magFilter = retroOn ? NearestFilter : LinearFilter;
  texture.minFilter = retroOn ? NearestFilter : LinearMipmapLinearFilter;
  // An update without a picture gives a warning. The loader updates the texture later.
  if (texture.image) texture.needsUpdate = true;
}

/** Loads a texture that repeats on a surface. */
export function loadSurfaceTexture(url: string, onError: () => void): Texture {
  const texture = new TextureLoader().load(url, undefined, undefined, onError);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  textures.add(texture);
  setFilters(texture);
  return texture;
}

/**
 * Debug data: the graphics memory of all loaded model and surface textures in bytes, how many of them are GPU texture
 * files with their part of the memory, and the largest plain textures.
 */
export function textureMemory(): { bytes: number; count: number; compressed: number; compressedBytes: number; largestPlain: string[] } {
  let bytes = 0;
  let compressed = 0;
  let compressedBytes = 0;
  const plain: { name: string; size: number }[] = [];
  for (const texture of textures) {
    const packed = texture as Texture & { isCompressedTexture?: boolean; mipmaps?: { data: ArrayBufferView }[] };
    const image = texture.image as { width?: number; height?: number } | null;
    if (packed.isCompressedTexture) {
      compressed += 1;
      for (const level of packed.mipmaps ?? []) compressedBytes += level.data.byteLength;
    } else if (image?.width && image.height) {
      const size = (image.width * image.height * 4 * 4) / 3;
      bytes += size;
      plain.push({ name: `${texture.name || "no name"} ${image.width}x${image.height}`, size });
    }
  }
  plain.sort((a, b) => b.size - a.size);
  return { bytes: bytes + compressedBytes, count: textures.size, compressed, compressedBytes, largestPlain: plain.slice(0, 8).map((entry) => entry.name) };
}

/** Lets retro mode change the filters of a texture from a model file. */
export function useModelTexture(texture: Texture): void {
  texture.anisotropy = 8;
  textures.add(texture);
  setFilters(texture);
}

/** Removes a disposed model texture from the texture list (debug memory and the filter changes). */
export function forgetModelTexture(texture: Texture): void {
  textures.delete(texture);
}

/**
 * In retro mode, a level surface draws its back side too. The snap opens thin gaps between kit pieces and between grey boxes,
 * and a gap then shows the inside of the same wall in nearly its color, not the dark space behind it.
 * The shadow keeps its side. Clear and cutout materials and materials with both sides already do not change.
 * The material also gets the retro depth (RETRO_DEPTH above): back sides behind, layers in front.
 */
export function fillSeamsInRetro(material: MeshLambertMaterial): void {
  if (material.side !== FrontSide || material.transparent || material.alphaTest > 0 || solids.has(material)) return;
  // Without its own shadow side, a material with both sides casts its shadow from both sides.
  material.shadowSide ??= BackSide;
  solids.add(material);
  material.addEventListener("dispose", () => solids.delete(material));
  if (retroOn || headsetOn) setSolid(material);
}

/** A person with a headset looks into and behind each thing, so there each surface of the level and of the objects has a back side. */
export function setHeadset(on: boolean): void {
  if (on === headsetOn) return;
  headsetOn = on;
  for (const material of [...solids, ...objects]) setSolid(material);
}

/** The surface of an object model draws its back side in a headset. */
export function fillBackInHeadset(material: MeshLambertMaterial): void {
  if (material.side !== FrontSide || material.transparent || material.alphaTest > 0 || solids.has(material) || objects.has(material)) return;
  material.shadowSide ??= BackSide;
  objects.add(material);
  material.addEventListener("dispose", () => objects.delete(material));
  if (headsetOn) setSolid(material);
}

/** Both sides in retro mode and in a headset, each with its own depth. The front side only in normal mode. */
function setSolid(material: MeshLambertMaterial): void {
  const retro = retroOn && solids.has(material);
  material.side = retro || headsetOn ? DoubleSide : FrontSide;
  const defines = { ...material.defines } as Record<string, string>;
  if (retro) defines.RETRO_DEPTH = "";
  else delete defines.RETRO_DEPTH;
  if (headsetOn) defines.BACK_BEHIND = "";
  else delete defines.BACK_BEHIND;
  material.defines = defines;
  material.needsUpdate = true;
}

/**
 * In retro mode, a decal (or an effect strip on a surface) draws a little in front of the surface behind it.
 * Without it, the surface came through the decals 2 to 3 cm in front of it.
 */
export function liftInRetro(material: Material): void {
  if (lifted.has(material)) return;
  lifted.add(material);
  material.addEventListener("dispose", () => lifted.delete(material));
  setLift(material);
}

function setLift(material: Material): void {
  material.polygonOffset = retroOn;
  material.polygonOffsetFactor = retroOn ? LIFT : 0;
  material.polygonOffsetUnits = retroOn ? LIFT : 0;
}

/** A piece of retro work. `alive` tells if its level still shows. */
interface RetroPiece {
  readonly start: () => void | Promise<void>;
  readonly alive: () => boolean;
}
/** Work that waits for the first switch to retro mode, and work that waits for its turn. */
let retroStarts: RetroPiece[] = [];
const retroQueue: RetroPiece[] = [];
let retroRunning = false;

/**
 * Runs `start` one time in retro mode: soon if retro mode is on, else after the first switch to retro mode.
 * It runs only while `alive` is true (the level still shows). Normal mode does not pay for retro work.
 * The pieces run one at a time, each in its own task, and a piece that gives a promise holds the queue until it ends.
 * One block of all work took 2 to 7 seconds in a large level, and the game lost its server connection.
 */
export function whenRetro(start: () => void | Promise<void>, alive: () => boolean): void {
  if (retroOn) {
    retroQueue.push({ start, alive });
    runNext();
  } else {
    retroStarts.push({ start, alive });
  }
}

/** The pieces of retro work that did not end. Browser tests wait for 0. */
export function retroWorkPending(): number {
  return retroQueue.length + (retroRunning ? 1 : 0);
}

function runNext(): void {
  if (retroRunning) return;
  const next = retroQueue.shift();
  if (!next) return;
  retroRunning = true;
  setTimeout(() => {
    const end = () => {
      retroRunning = false;
      runNext();
    };
    let result: void | Promise<void>;
    try {
      result = next.alive() ? next.start() : undefined;
    } catch (error) {
      end();
      throw error;
    }
    // An error stays uncaught, so the browser tests see it.
    Promise.resolve(result).then(end, (error: unknown) => {
      end();
      throw error;
    });
  }, 0);
}

/**
 * Runs `draw` with the vertex snap off. For pictures in a full-size canvas of their own (the cast page): the snap grid
 * fits the game picture, so it would move their vertices by large steps.
 */
export function withoutSnap(draw: () => void): void {
  const saved = Object.values(snapGrids).map((grid) => grid.value.clone());
  for (const grid of Object.values(snapGrids)) grid.value.set(0, 0);
  try {
    draw();
  } finally {
    Object.values(snapGrids).forEach((grid, index) => grid.value.copy(saved[index]!));
  }
}

/** Changes all materials and textures. The size is the size of the rendered picture in pixels. */
export function setRetro(on: boolean, width: number, height: number): void {
  for (const grid of Object.values(snapGrids)) {
    // Screen positions go from -1 to 1, so half of the size is one unit.
    if (on) grid.value.set(width / 2 / grid.pixels, height / 2 / grid.pixels);
    else grid.value.set(0, 0);
  }
  if (on === retroOn) return;
  retroOn = on;
  for (const texture of textures) setFilters(texture);
  for (const material of lifted) setLift(material);
  if (on) {
    retroQueue.push(...retroStarts);
    retroStarts = [];
    runNext();
  }
  for (const material of solids) setSolid(material);
}

/** Makes a copy of a game material. The copy supports retro mode. */
export function copyMaterial(source: MeshLambertMaterial, changes: MeshLambertMaterialParameters = {}): MeshLambertMaterial {
  // `opacity` holds the alpha of the glTF base color (lantern glass). Without it, a clear material drew opaque.
  const { name, map, color, vertexColors, transparent, opacity, alphaTest, side, depthWrite, normalMap, emissiveMap, emissiveIntensity } = source;
  // The glTF loader already turned the y of `normalScale` for meshes without tangents. Keep its value.
  const normalScale = source.normalScale?.clone();
  const emissive = source.emissive?.clone();
  const material = createMaterial({
    name, map, color, vertexColors, transparent, opacity, alphaTest, side, depthWrite, normalMap, normalScale,
    emissive, emissiveMap, emissiveIntensity, ...changes,
  });
  // The glTF extras (Blender custom properties), for example `flow` of an effect material.
  material.userData = { ...source.userData };
  return material;
}
