import { Mesh, Vector2, Vector4 } from "three";
import type { Material, MeshLambertMaterial, Object3D, Texture } from "three";
import layout from "@game/data/view/stoneBlocks.json" with { type: "json" };
import look from "@game/data/view/look.json" with { type: "json" };
import { copyMaterial } from "./materials.ts";

/**
 * Block walls without a visible repeat. The wall texture has 12 painted blocks on 3 m, so a player saw the same blocks
 * again and again. Here each block of the world takes its own picture:
 * - from one of the two theme textures (the slot and its variant `__v1`),
 * - from its own place or from a block of almost the same size,
 * - as painted or mirrored left to right,
 * - a little lighter, darker, warmer or cooler.
 * Some wide blocks become two narrow blocks, so the pattern of the joints changes too.
 * All painted joints stay where they are, so the pushed-out stones of the kit still fit. The choice comes from the world position
 * of the block. It is the same on each side of a kit piece edge, and the same in each run.
 *
 * The rule needs no new texture and no level export. Both materials of a slot become one, so it saves draw calls.
 * It works on faces with the UV rule of the kit (`MeshBuilder.project`: walls along the world axes, one tile for 3 m).
 * Other faces (floors, tops, slanted stones) keep the plain texture.
 */

export interface Block {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export const BLOCKS: readonly Block[] = layout.blocks.map(([left, top, right, bottom]) => ({ left: left!, top: top!, right: right!, bottom: bottom! }));

/** The numbers of source blocks for each block. The shader reads four. */
const CHOICES = 4;

/** The blocks whose picture fits on a block: width and height differ by at most `limit` (1.3 is 30 %). The block itself is first. */
export function fittingBlocks(index: number, limit: number, blocks: readonly Block[] = BLOCKS): number[] {
  const size = (block: Block) => [block.right - block.left, block.bottom - block.top] as const;
  const [w, h] = size(blocks[index]!);
  const stretch = (other: Block) => {
    const [ow, oh] = size(other);
    return Math.max(w / ow, ow / w, h / oh, oh / h);
  };
  return blocks
    .map((block, i) => ({ i, stretch: i === index ? 0 : stretch(block) }))
    .filter((entry) => entry.stretch <= limit)
    .sort((a, b) => a.stretch - b.stretch)
    .slice(0, CHOICES)
    .map((entry) => entry.i);
}

/** The two blocks whose pictures fit best on one half of a wide block. */
export function halfBlocks(index: number, blocks: readonly Block[] = BLOCKS): [number, number] {
  const whole = blocks[index]!;
  const half: Block = { ...whole, right: (whole.left + whole.right) / 2 };
  const [first, second] = fittingBlocks(blocks.length, Infinity, [...blocks, half]).slice(1);
  return [first!, second!];
}

const rects = { value: BLOCKS.map((b) => new Vector4(b.left, b.top, b.right, b.bottom)) };
const sources = {
  value: BLOCKS.map((_, index) => {
    const fits = fittingBlocks(index, look.stoneBlocks.maxStretch);
    return new Vector4(...([0, 1, 2, 3].map((n) => fits[n % fits.length]!) as [number, number, number, number]));
  }),
};

const halves = { value: BLOCKS.map((_, index) => new Vector2(...halfBlocks(index))) };

const VERTEX_HEAD = "varying vec3 vStonePosition;\nvarying vec3 vStoneNormal;\n";
const VERTEX = `#include <project_vertex>
vStonePosition = (modelMatrix * vec4(transformed, 1.0)).xyz;
vStoneNormal = mat3(modelMatrix) * normal;`;

const FRAGMENT_HEAD = /* glsl */ `
varying vec3 vStonePosition;
varying vec3 vStoneNormal;
uniform sampler2D stoneMap;
uniform sampler2D stoneNormalMap;
uniform vec4 stoneRects[${BLOCKS.length}];
uniform vec4 stoneSources[${BLOCKS.length}];
uniform vec2 stoneHalves[${BLOCKS.length}];
vec2 stoneUv;
vec2 stoneDx;
vec2 stoneDy;
vec3 stoneTint = vec3(1.0);
float stoneMirror = 1.0;
bool stoneSecond = false;

uint stoneHash(uint n) {
  n = n * 747796405u + 2891336453u;
  n = ((n >> ((n >> 28u) + 4u)) ^ n) * 277803737u;
  return (n >> 22u) ^ n;
}

/** The wall direction of the UVs: (1, 0) or (-1, 0) along x, (0, 1) or (0, -1) along z. (0, 0): not a kit wall face. */
vec2 stoneAxis(vec2 uv) {
  vec3 n = vStoneNormal;
  float perMeter = 1.0 / ${look.wallMetersPerTile.toFixed(1)};
  vec2 along = vStonePosition.xz * perMeter;
  vec2 uvWidth = fwidth(uv);
  // The V of the texture goes down and the height goes up. On other faces their sum is not constant.
  bool upright = fwidth(vStonePosition.y * perMeter + uv.y) < 0.02 * uvWidth.y + 1e-5;
  vec2 axis = abs(n.x) > abs(n.z) ? vec2(0.0, n.x > 0.0 ? -1.0 : 1.0) : vec2(n.z > 0.0 ? 1.0 : -1.0, 0.0);
  float shift = dot(axis, along) - uv.x;
  bool straight = fwidth(shift) < 0.02 * uvWidth.x + 1e-5;
  vec2 other = axis.x == 0.0 ? vec2(n.z > 0.0 ? 1.0 : -1.0, 0.0) : vec2(0.0, n.x > 0.0 ? -1.0 : 1.0);
  float otherWidth = fwidth(dot(other, along) - uv.x);
  bool stretched = uvWidth.x < 0.35 * perMeter * (fwidth(vStonePosition.x) + fwidth(vStonePosition.z));
  if (!upright || abs(n.y) > 0.7 * length(n)) return vec2(0.0);
  if (straight) return axis;
  // The slanted edge of a pillar can have the UVs of the other wall direction.
  if (otherWidth < 0.02 * uvWidth.x + 1e-5 && min(abs(n.x), abs(n.z)) > 0.1 * length(n)) return other;
  // The side of a pushed-out stone shows the stretched edge of the front. The front has the other wall direction.
  if (stretched) {
    vec2 front = axis.x == 0.0 ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
    float plus = dot(front, along) - uv.x;
    float minus = -dot(front, along) - uv.x;
    if (abs(plus - round(plus)) < 0.015) return front;
    if (abs(minus - round(minus)) < 0.015) return -front;
  }
  return vec2(0.0);
}

void pickStone(vec2 uv) {
  stoneUv = uv;
  stoneDx = dFdx(uv);
  stoneDy = dFdy(uv);
  vec2 axis = stoneAxis(uv);
  if (axis == vec2(0.0)) return;
  vec2 place = fract(uv);
  vec4 rect = vec4(0.0);
  int block = -1;
  for (int i = 0; i < ${BLOCKS.length}; i++) {
    rect = stoneRects[i];
    // A block can go over the right or the bottom edge of the tile.
    vec2 p = place + vec2(place.x < rect.x ? 1.0 : 0.0, place.y < rect.y ? 1.0 : 0.0);
    if (p.x <= rect.z && p.y <= rect.w) {
      place = p;
      block = i;
      break;
    }
  }
  if (block < 0) return;
  // The center of this block in the world, in steps of 0.25 m. It is the same number on the whole block.
  vec2 toCenter = ((rect.xy + rect.zw) * 0.5 - place) * ${look.wallMetersPerTile.toFixed(1)};
  float along = dot(abs(axis), vStonePosition.xz) + (axis.x + axis.y) * toCenter.x;
  float height = vStonePosition.y - toCenter.y;
  ivec2 cell = ivec2(floor(vec2(along, height) * 4.0 + 0.37));
  uint side = uint(int(axis.x) + 2 * int(axis.y) + 2);
  uint roll = stoneHash(uint(cell.x + 4096) + stoneHash(uint(cell.y + 4096) + stoneHash(side)));
  int from = int(stoneSources[block][int(roll & 3u)]);
  uint cut = stoneHash(roll);
  float width = rect.z - rect.x;
  if (width > ${look.stoneBlocks.splitWidth.toFixed(3)} && float(cut & 255u) < 256.0 * ${look.stoneBlocks.splitChance.toFixed(3)}) {
    // Two narrow blocks.
    float joint = rect.x + width * (0.5 + (float((cut >> 8u) & 255u) / 127.5 - 1.0) * ${look.stoneBlocks.splitShift.toFixed(3)});
    bool right = place.x > joint;
    if (right) rect.x = joint;
    else rect.z = joint;
    roll = stoneHash(cut + (right ? 1u : 2u));
    from = int(stoneHalves[block][int((cut >> 16u) & 1u) == (right ? 1 : 0) ? 0 : 1]);
  }
  vec4 source = stoneRects[from];
  stoneSecond = (roll & 4u) != 0u && (from != ${look.stoneBlocks.sootBlock} || block == from);
  stoneMirror = (roll & 8u) != 0u ? -1.0 : 1.0;
  vec2 inside = (place - rect.xy) / (rect.zw - rect.xy);
  if (stoneMirror < 0.0) inside.x = 1.0 - inside.x;
  vec2 scale = (source.zw - source.xy) / (rect.zw - rect.xy) * vec2(stoneMirror, 1.0);
  stoneUv = source.xy + inside * (source.zw - source.xy);
  stoneDx *= scale;
  stoneDy *= scale;
  float light = float((roll >> 8u) & 255u) / 127.5 - 1.0;
  float warm = float((roll >> 16u) & 255u) / 127.5 - 1.0;
  stoneTint = vec3(1.0 + light * ${look.stoneBlocks.light.toFixed(3)}) * (1.0 + warm * ${look.stoneBlocks.warm.toFixed(3)} * vec3(1.0, 0.0, -1.0));
}

/** The jump of the UVs at a block edge must not change the mip level, so the shader gives the size of a pixel itself. */
vec4 stoneTexel(sampler2D first, sampler2D second) {
  return stoneSecond ? textureGrad(second, stoneUv, stoneDx, stoneDy) : textureGrad(first, stoneUv, stoneDx, stoneDy);
}
`;

/** Replaces shader text. A three.js update that changes the text stops the game with a clear message. */
function swap(code: string, from: string, to: string): string {
  if (!code.includes(from)) throw new Error(`The three.js shader code changed: "${from}" is missing. Update view/stoneBlocks.ts.`);
  return code.replace(from, to);
}

const MAP_CHUNK = "#include <map_fragment>";
const MAP = `#ifdef USE_MAP
pickStone(vMapUv);
diffuseColor *= stoneTexel(map, stoneMap);
diffuseColor.rgb *= stoneTint;
#endif`;
const NORMAL_CHUNK = "#include <normal_fragment_maps>";
const NORMAL = `#ifdef USE_NORMALMAP_TANGENTSPACE
vec3 mapN = stoneTexel(normalMap, stoneNormalMap).xyz * 2.0 - 1.0;
mapN.x *= stoneMirror;
mapN.xy *= normalScale;
normal = normalize(tbn * mapN);
#endif`;

/** Gives a wall material the stone rule. `second` holds the textures of the theme variant. */
export function mixStones(material: MeshLambertMaterial, second: { map: Texture | null; normalMap: Texture | null }): void {
  const base = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    base.call(material, shader, renderer);
    Object.assign(shader.uniforms, {
      stoneMap: { value: second.map ?? material.map },
      stoneNormalMap: { value: second.normalMap ?? material.normalMap },
      stoneRects: rects,
      stoneSources: sources,
      stoneHalves: halves,
    });
    shader.vertexShader = VERTEX_HEAD + swap(shader.vertexShader, "#include <project_vertex>", VERTEX);
    shader.fragmentShader = swap(swap(swap(shader.fragmentShader, MAP_CHUNK, MAP), NORMAL_CHUNK, NORMAL), "void main() {", `${FRAGMENT_HEAD}\nvoid main() {`);
  };
  material.customProgramCacheKey = () => `${key} stones`;
}

const surfaces = new Set<string>(layout.materials);
/** The theme slot of a material, or `undefined` if it is not a wall with the block layout. `__v1` is the theme variant. */
export function stoneSlot(name: string): string | undefined {
  const slot = name.replace(/__v\d+$/, "");
  return surfaces.has(slot) ? slot : undefined;
}

/**
 * Finds the block walls of a level scene and gives each theme slot one material with the stone rule. Call it before the
 * draw call merge. Returns the number of meshes with the rule.
 */
export function varyStones(scene: Object3D): number {
  const walls = new Map<string, Mesh[]>();
  scene.traverse((object) => {
    if (!(object instanceof Mesh) || Array.isArray(object.material)) return;
    const { name, userData } = object.material as Material;
    const slot = stoneSlot(name);
    // A wall with caustic light has its own shader code already. It keeps its plain texture.
    if (slot && userData.caustics === undefined) walls.set(slot, [...(walls.get(slot) ?? []), object]);
  });
  let count = 0;
  for (const [slot, meshes] of walls) {
    const material = (mesh: Mesh) => mesh.material as MeshLambertMaterial;
    const first = material(meshes.find((mesh) => material(mesh).name === slot) ?? meshes[0]!);
    const second = meshes.map(material).find((other) => other.map !== first.map) ?? first;
    // A copy: the loaded model keeps its own materials for the next start of the level.
    const mixed = copyMaterial(first, { name: slot });
    mixStones(mixed, second);
    for (const mesh of meshes) mesh.material = mixed;
    count += meshes.length;
  }
  return count;
}
