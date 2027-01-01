import { Color, Mesh, PlaneGeometry, ShaderMaterial, UniformsLib, UniformsUtils, Vector3, Vector4 } from "three";
import type { Texture } from "three";
import sea from "@game/data/view/sea.json" with { type: "json" };
import type { RingLayout } from "./sky.ts";
import { waterTime } from "./water.ts";

export interface SeaLamp {
  readonly position: readonly [number, number, number];
  readonly color: string;
  readonly power: number;
}

const VERTEX = /* glsl */ `
varying vec3 vPlace;
#include <fog_pars_vertex>
void main() {
  vec4 place = modelMatrix * vec4(position, 1.0);
  vPlace = place.xyz;
  vec4 mvPosition = viewMatrix * place;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

/** The random surface of the water. The view from below (drowning.ts) and the foam (splash.ts) use it too. */
export const WAVE_NOISE = /* glsl */ `
float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
/** The slope of a smooth random surface: the derivative of value noise. */
vec2 slope(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  vec2 du = 6.0 * f * (1.0 - f);
  float a = hash(i), b = hash(i + vec2(1.0, 0.0)), c = hash(i + vec2(0.0, 1.0)), d = hash(i + vec2(1.0, 1.0));
  float k = a - b - c + d;
  return du * vec2(b - a + k * u.y, c - a + k * u.x);
}`;

/**
 * Dark water that mostly shows reflections: the sky mist, the far shore, the moon and the lanterns. There is no mirror pass.
 * Each reflection is computed from the direction of the mirrored ray, so it costs little on a phone.
 */
const FRAGMENT = /* glsl */ `
uniform float time;
uniform vec3 deep;
uniform vec3 skyLow;
uniform vec3 waveMeters;
uniform vec3 waveSlope;
uniform vec3 waveSpeed;
uniform float calmMeters;
uniform vec3 moonDirection;
uniform vec3 moonColor;
uniform sampler2D shoreMap;
uniform vec4 shoreRing;   // center x, center z, radius, strength (0: no shore)
uniform vec4 shoreSpan;   // bottom, top, turn, arc
uniform float shoreRepeats;
uniform vec4 lampPlace[LAMPS];
uniform vec3 lampColor[LAMPS];
uniform vec3 lampShape;   // wide, tall, far meters
varying vec3 vPlace;
#include <fog_pars_fragment>

${WAVE_NOISE}

void main() {
  vec3 toEye = cameraPosition - vPlace;
  float far = length(toEye);
  vec3 eye = toEye / far;
  // Small waves vanish with the distance. Without this they flicker.
  float calm = 1.0 / (1.0 + far / calmMeters * 2.0);
  vec2 wave = slope(vPlace.xz / waveMeters.x + vec2(0.8, 0.5) * time * waveSpeed.x / waveMeters.x) * waveSlope.x;
  wave += slope(vPlace.xz / waveMeters.y + vec2(-0.5, 0.7) * time * waveSpeed.y / waveMeters.y) * waveSlope.y * mix(0.45, 1.0, calm);
  // The finest ripples only show near the player. They break the lantern light into short dashes.
  float near = 1.0 - smoothstep(4.0, 22.0, far);
  vec2 ripple = slope(vPlace.xz * vec2(3.1, 4.3) + vec2(0.7, -0.6) * time) + 0.6 * slope(vPlace.zx * vec2(7.9, 6.1) - vec2(0.9, 0.5) * time);
  wave += ripple * 0.022 * near;
  wave += slope(vPlace.xz / waveMeters.z + vec2(0.3, -0.9) * time * waveSpeed.z / waveMeters.z) * waveSlope.z * calm * calm;
  vec3 normal = normalize(vec3(-wave.x, 1.0, -wave.y));
  vec3 ray = reflect(-eye, normal);
  ray.y = abs(ray.y);
  float mirror = 0.04 + 0.96 * pow(1.0 - max(dot(eye, normal), 0.0), 5.0);

  vec3 color = mix(deep, skyLow, mirror * (1.0 - smoothstep(0.0, 0.7, ray.y) * 0.7));

  // The moon: a broken path of light toward the player.
  float moon = max(dot(ray, moonDirection), 0.0);
  color += moonColor * (pow(moon, 900.0) * 1.4 + pow(moon, 90.0) * 0.1) * (0.25 + mirror);

  // The far shore: the mirrored ray meets the picture ring.
  if (shoreRing.w > 0.0) {
    vec2 from = vPlace.xz - shoreRing.xy;
    vec2 along = normalize(ray.xz);
    float b = dot(from, along);
    float reach = -b + sqrt(max(b * b - dot(from, from) + shoreRing.z * shoreRing.z, 0.0));
    vec2 hit = from + along * reach;
    float angle = mod(atan(hit.x, hit.y) - shoreSpan.z, 6.2831853);
    float u = angle / shoreSpan.w;
    float rise = ray.y / max(length(ray.xz), 0.05) * reach;
    vec3 light = vec3(0.0);
    // The waves stretch each light downward.
    for (int i = 0; i < 4; i++) {
      float v = (vPlace.y + rise * (0.35 + 0.35 * float(i)) - shoreSpan.x) / (shoreSpan.y - shoreSpan.x);
      vec4 texel = texture2D(shoreMap, vec2(-u * shoreRepeats, clamp(v, 0.01, 0.99)));
      light += texel.rgb * texel.a;
    }
    float ends = smoothstep(0.0, 0.14, u) * smoothstep(1.0, 0.86, u);
    color += light * 0.25 * shoreRing.w * ends * mirror;
  }

  // The lanterns: a long streak below each one.
  vec2 toPlace = vPlace.xz - cameraPosition.xz;
  float flat2 = length(toPlace);
  for (int i = 0; i < LAMPS; i++) {
    if (lampPlace[i].w <= 0.0) continue;
    vec2 toLamp = lampPlace[i].xz - cameraPosition.xz;
    float lampFar = length(toLamp);
    // Only water between the player and the lantern mirrors it.
    float between = smoothstep(lampFar, lampFar * 0.55, flat2) * smoothstep(lampShape.z, lampShape.z * 0.5, lampFar);
    if (between <= 0.0) continue;
    vec2 dir = toPlace / flat2;
    float side = (dir.x * toLamp.y - dir.y * toLamp.x) / lampFar + (wave.x * dir.y - wave.y * dir.x) * 1.1;
    vec3 lamp = lampPlace[i].xyz - vPlace;
    float up = ray.y - lamp.y / length(lamp);
    float streak = exp(-side * side / (lampShape.x * lampShape.x)) * exp(-up * up / (lampShape.y * lampShape.y));
    color += lampColor[i] * lampPlace[i].w * streak * streak * between * (0.05 + mirror);
  }

  gl_FragColor = vec4(color, 1.0);
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

/** The ring of the sky that the water mirrors, with its picture. */
export interface MirroredRing {
  readonly layout: RingLayout;
  readonly texture: Texture;
}

/** The deep water around a level, at the height `y`. */
export class Sea {
  readonly mesh: Mesh<PlaneGeometry, ShaderMaterial>;

  constructor(y: number, center: readonly [number, number], radius: number, lamps: readonly SeaLamp[]) {
    const { water } = sea;
    const size = 2 * (radius + water.beyondMeters);
    const geometry = new PlaneGeometry(size, size);
    geometry.rotateX(-Math.PI / 2);
    const { max, strength, wide, tall, farMeters } = water.lamps;
    const shown = lamps.slice(0, max);
    const material = new ShaderMaterial({
      name: "sea",
      defines: { LAMPS: max },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      fog: true,
      uniforms: {
        ...UniformsUtils.clone(UniformsLib.fog),
        deep: { value: new Color(water.deep) },
        skyLow: { value: new Color(water.sky) },
        waveMeters: { value: new Vector3(...water.waveMeters) },
        waveSlope: { value: new Vector3(...water.waveSlope) },
        waveSpeed: { value: new Vector3(...water.waveSpeed) },
        calmMeters: { value: water.calmMeters },
        moonDirection: { value: new Vector3(0, 1, 0) },
        moonColor: { value: new Color(0, 0, 0) },
        shoreMap: { value: null },
        shoreRing: { value: new Vector4(0, 0, 1, 0) },
        shoreSpan: { value: new Vector4(0, 1, 0, 1) },
        shoreRepeats: { value: 1 },
        lampPlace: {
          value: Array.from({ length: max }, (_, i) => (shown[i] ? new Vector4(...shown[i].position, shown[i].power * strength) : new Vector4())),
        },
        lampColor: { value: Array.from({ length: max }, (_, i) => new Color(shown[i]?.color ?? "#000000")) },
        lampShape: { value: new Vector3(wide, tall, farMeters) },
      },
    });
    // One clock for all water (`stepWater`). `UniformsUtils` would copy it.
    material.uniforms.time = waterTime;
    this.mesh = new Mesh(geometry, material);
    this.mesh.position.set(center[0], y, center[1]);
    this.mesh.name = "sea";
  }

  setMoon(direction: Vector3 | undefined): void {
    const { moonDirection, moonColor } = this.mesh.material.uniforms;
    if (direction) (moonDirection!.value as Vector3).copy(direction).normalize();
    (moonColor!.value as Color).set(direction ? sea.water.moon.color : "#000000").multiplyScalar(sea.water.moon.strength);
  }

  setShore(ring: MirroredRing | undefined): void {
    const { shoreMap, shoreRing, shoreSpan, shoreRepeats } = this.mesh.material.uniforms;
    if (!ring) return void ((shoreRing!.value as Vector4).w = 0);
    const { center, radius, bottom, top, turn, arc, repeats } = ring.layout;
    shoreMap!.value = ring.texture;
    (shoreRing!.value as Vector4).set(center[0], center[1], radius, sea.water.shore);
    (shoreSpan!.value as Vector4).set(bottom, top, turn, arc);
    shoreRepeats!.value = repeats;
  }
}
