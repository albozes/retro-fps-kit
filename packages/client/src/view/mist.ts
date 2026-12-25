import { Color, InstancedBufferAttribute, InstancedMesh, Object3D, PlaneGeometry, ShaderMaterial } from "three";
import { boxBounds, coversFromAbove } from "@kit/sim";
import type { Level } from "@kit/sim";
import sea from "@game/data/view/sea.json" with { type: "json" };
import { random } from "./fxShared.ts";
import { levelExtent } from "./sky.ts";
import { waterTime } from "./water.ts";

export interface MistCard {
  readonly x: number;
  readonly z: number;
  readonly width: number;
  readonly height: number;
  readonly seed: number;
}

/**
 * The places of the mist cards: over open water, near the level, and never in a wall or a floor. A card turns to the
 * player, so it needs its half width as free space on all sides.
 */
export function mistCards(level: Pick<Level, "boxes">, settings = sea.mist): MistCard[] {
  const next = random(settings.seed);
  const { center, radius } = levelExtent(level);
  const between = ([from, to]: readonly number[]) => from! + (to! - from!) * next();
  const cards: MistCard[] = [];
  for (let tries = 0; tries < 4000 && cards.length < settings.cards; tries += 1) {
    const reach = radius + settings.nearMeters;
    const x = center[0] + (next() * 2 - 1) * reach;
    const z = center[1] + (next() * 2 - 1) * reach;
    const width = between(settings.width);
    const height = between(settings.height);
    if (level.boxes.some((box) => coversFromAbove(box, x, z, width / 2 + settings.clearMeters))) continue;
    const near = level.boxes.some((box) => {
      const [west, north, east, south] = boxBounds(box);
      return Math.hypot(Math.max(west - x, 0, x - east), Math.max(north - z, 0, z - south)) < settings.nearMeters;
    });
    if (!near) continue;
    cards.push({ x, z, width, height, seed: next() * 100 });
  }
  return cards;
}

const VERTEX = /* glsl */ `
attribute vec4 card;   // width, height, seed, drift phase
uniform float time;
uniform float drift;
varying vec2 vUv;
varying float vSeed;
varying float vFar;
void main() {
  vec4 middle = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  middle.xz += vec2(sin(time * drift * 0.21 + card.z), cos(time * drift * 0.17 + card.z * 1.7)) * 1.4;
  vec2 toEye = cameraPosition.xz - middle.xz;
  vFar = length(toEye);
  vec2 side = vec2(toEye.y, -toEye.x) / max(vFar, 0.001);
  vec3 place = middle.xyz;
  place.xz += side * position.x * card.x;
  place.y += (position.y + 0.5) * card.y;
  vUv = uv;
  vSeed = card.z;
  gl_Position = projectionMatrix * viewMatrix * vec4(place, 1.0);
}`;

const FRAGMENT = /* glsl */ `
uniform float time;
uniform float drift;
uniform vec3 color;
uniform float opacity;
uniform vec4 fades;
varying vec2 vUv;
varying float vSeed;
varying float vFar;
float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  vec2 p = vec2(vUv.x * 4.0 + vSeed + time * drift * 0.12, vUv.y * 1.6 - time * drift * 0.05);
  float cloud = noise(p) * 0.5 + noise(p * 2.1 + 3.7) * 0.32 + noise(p * 4.3 + 9.1) * 0.18;
  float sides = smoothstep(0.0, 0.35, vUv.x) * smoothstep(1.0, 0.65, vUv.x);
  // Thick over the water, thin at the top. The lowest edge is soft too, so no line shows on the water.
  float rise = smoothstep(0.0, 0.16, vUv.y) * (1.0 - smoothstep(0.2, 0.95, vUv.y));
  float alpha = smoothstep(0.28, 0.8, cloud) * sides * rise * opacity;
  alpha *= smoothstep(fades.x, fades.y, vFar) * (1.0 - smoothstep(fades.z, fades.w, vFar));
  gl_FragColor = vec4(color, alpha);
  #include <colorspace_fragment>
}`;

/** Banks of mist that drift over the deep water. One draw call. */
export function createMist(level: Level): InstancedMesh | undefined {
  if (level.deepWater === undefined) return undefined;
  const { mist } = sea;
  const cards = mistCards(level);
  if (cards.length === 0) return undefined;
  const geometry = new PlaneGeometry(1, 1);
  geometry.setAttribute("card", new InstancedBufferAttribute(new Float32Array(cards.flatMap(({ width, height, seed }) => [width, height, seed, 0])), 4));
  const material = new ShaderMaterial({
    name: "mist",
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false,
    uniforms: {
      drift: { value: mist.driftSpeed },
      color: { value: new Color(mist.color) },
      opacity: { value: mist.opacity },
      fades: { value: [...mist.nearFade, ...mist.farFade] },
    },
  });
  material.uniforms.time = waterTime;
  const mesh = new InstancedMesh(geometry, material, cards.length);
  const at = new Object3D();
  cards.forEach(({ x, z }, i) => {
    at.position.set(x, level.deepWater! - 0.1, z);
    at.updateMatrix();
    mesh.setMatrixAt(i, at.matrix);
  });
  // The cards turn and drift in the shader, so the bounds of the plane say nothing.
  mesh.frustumCulled = false;
  mesh.name = "mist";
  mesh.renderOrder = 3;
  return mesh;
}
