import { Vector2 } from "three";
import type { Color, Mesh, MeshLambertMaterial } from "three";
import { addVertexSnap, createMaterial } from "./materials.ts";

/** The look of the liquid. Lengths in meters. */
const LOOK = {
  /** The liquid has picture points like a coarse texture: so many on one meter. */
  pointsPerMeter: 110,
  /** Seconds until the liquid is at full light after the machine is done. */
  wakeSeconds: 2.5,
  /** The speed of all motion before and after that. */
  calm: 0.4,
  lively: 1,
};

const HEAD = /* glsl */ `
uniform float tankTime;
uniform float tankPower;
uniform vec3 tankColor;
uniform vec3 tankWaiting;
uniform vec2 tankHalf;
varying vec3 vTankPoint;
varying vec3 vTankEye;
float tankHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float tankNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(tankHash(i), tankHash(i + vec2(1.0, 0.0)), f.x), mix(tankHash(i + vec2(0.0, 1.0)), tankHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float tankClouds(vec2 p) {
  return 0.55 * tankNoise(p) + 0.3 * tankNoise(p * 2.1 + 7.3) + 0.15 * tankNoise(p * 4.3 + 1.9);
}
vec3 tankLiquid() {
  vec3 ray = normalize(vTankPoint - vTankEye);
  // How far the look moves to the side for each meter into the liquid. Glass and water bend it a little toward the middle.
  vec2 slant = ray.xy / max(-ray.z, 0.3) * 0.75;
  vec2 p = floor(vTankPoint.xy * ${LOOK.pointsPerMeter.toFixed(1)} + 0.5) / ${LOOK.pointsPerMeter.toFixed(1)};
  float size = min(tankHalf.x, tankHalf.y);
  float t = tankTime;

  // Clouds at three depths. The far ones are darker and slower.
  float clouds = 0.0;
  for (int i = 0; i < 3; i += 1) {
    float n = float(i);
    vec2 q = p + slant * (0.06 + 0.2 * n);
    q += 0.09 * vec2(tankNoise(q * 5.0 + vec2(t * 0.35, n)), tankNoise(q * 5.0 + vec2(n, 9.0 - t * 0.3)));
    clouds += tankClouds(q * vec2(6.5, 4.5) + vec2(n * 7.7, -t * (0.55 - 0.13 * n))) * (0.46 - 0.12 * n);
  }
  clouds = smoothstep(0.32, 0.72, clouds);
  vec3 strong = pow(tankColor, vec3(1.7));
  vec3 lit = mix(strong * tankColor * 0.07, strong * 0.5, clouds);

  // The hot heart in the middle of the machine, with threads of light in it.
  vec2 h = (p + slant * 0.5) / size;
  float beat = 0.8 + 0.2 * tankNoise(vec2(t * 2.2, 3.0));
  float heart = exp(-dot(h, h) * 4.2) * beat;
  float threads = 1.0 - abs(2.0 * tankClouds((p + slant * 0.4) * 6.0 + vec2(sin(t * 0.5) * 0.6, -t * 0.9)) - 1.0);
  lit += mix(strong, tankColor, 0.5) * heart * (0.55 + 0.35 * clouds);
  lit += mix(tankColor, vec3(1.0), 0.3) * heart * heart * 0.7 * smoothstep(0.72, 1.0, threads);

  vec3 dark = tankWaiting * (0.4 + 1.6 * clouds);
  vec3 color = mix(dark, lit, tankPower);

  // Bubbles at four depths, from the back to the glass. Each column has its own speed.
  // Before the machine runs, a bubble has the color of the dark liquid, only brighter.
  vec3 ember = tankWaiting / max(max(tankWaiting.r, tankWaiting.g), max(tankWaiting.b, 0.001));
  vec3 shine = mix((ember * 0.8 + 0.06) * 0.3, mix(tankColor, vec3(1.0), 0.3), tankPower);
  for (int i = 3; i >= 0; i -= 1) {
    float n = float(i);
    float cell = 0.25 - 0.035 * n;
    vec2 q = (p + slant * (0.03 + 0.13 * n)) / cell + vec2(n * 3.37, 0.0);
    float column = floor(q.x);
    q.y -= t * (0.9 + 1.7 * tankHash(vec2(column, n + 2.0)));
    vec2 id = vec2(column, floor(q.y)) + n * 17.0;
    float chance = tankHash(id);
    if (chance > mix(0.16, 0.6, tankPower)) continue;
    float big = tankHash(id + 5.1);
    float radius = mix(0.09, 0.33, big * big);
    vec2 middle = vec2(0.5 + 0.13 * sin(t * (2.0 + 3.0 * big) + chance * 40.0), 0.5);
    vec2 away = fract(q) - middle;
    // A large bubble is flat, and it shakes.
    away.y *= 1.0 + 0.5 * big + 0.12 * sin(t * 7.0 + chance * 60.0);
    float far = length(away) / radius;
    float inside = 1.0 - smoothstep(0.88, 1.0, far);
    float rim = inside * smoothstep(0.5, 0.95, far);
    float spot = 1.0 - smoothstep(0.12, 0.3, length(away / radius - vec2(-0.38, 0.42)));
    float near = 1.0 - 0.22 * n;
    color = mix(color, color * 0.72, inside * 0.6 * near);
    color += shine * (rim * 0.75 + spot * 1.1) * near;
  }

  // Thick glass: dark at the edge, and a weak mirror of the room at the top left.
  float edge = length(vTankPoint.xy / tankHalf);
  color *= 1.0 - 0.7 * smoothstep(0.55, 1.0, edge);
  vec2 m = p / size;
  float mirror = smoothstep(0.62, 0.68, length(m)) * (1.0 - smoothstep(0.76, 0.82, length(m))) * smoothstep(0.55, 0.8, dot(normalize(m + 1e-4), normalize(vec2(-0.7, 0.7))));
  return color + mirror * mix(0.05, 0.22, tankPower) * mix(mix(vec3(0.6), ember, 0.6), vec3(0.85, 0.95, 1.0), tankPower);
}
`;

export interface TankColors {
  readonly waiting: Color;
  readonly done: Color;
}

/**
 * Liquid behind the glass of a machine (`TANK_<n>` in the model of an object): clouds, a hot heart and bubbles, with real
 * depth. The mesh is the glass. Its own front looks to the south in Blender (-Y), and its origin is the middle of the glass.
 * Before the machine is done, the liquid is dark and nearly still.
 */
export class TankGlass {
  readonly material: MeshLambertMaterial;
  private readonly time = { value: Math.random() * 50 };
  private readonly power = { value: 0 };

  constructor(mesh: Mesh, colors: TankColors) {
    mesh.geometry.computeBoundingBox();
    const box = mesh.geometry.boundingBox!;
    const uniforms = {
      tankTime: this.time,
      tankPower: this.power,
      tankColor: { value: colors.done },
      tankWaiting: { value: colors.waiting },
      tankHalf: { value: new Vector2((box.max.x - box.min.x) / 2, (box.max.y - box.min.y) / 2) },
    };
    this.material = createMaterial({ color: "#05080a", emissive: "#ffffff" });
    this.material.onBeforeCompile = (shader) => {
      addVertexSnap(shader);
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = `varying vec3 vTankPoint;\nvarying vec3 vTankEye;\n${shader.vertexShader}`.replace("#include <begin_vertex>", "#include <begin_vertex>\nvTankPoint = position;\nvTankEye = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;");
      shader.fragmentShader = `${HEAD}${shader.fragmentShader}`.replace("#include <emissivemap_fragment>", "totalEmissiveRadiance = tankLiquid();");
    };
    this.material.customProgramCacheKey = () => "tankGlass";
    mesh.material = this.material;
  }

  update(seconds: number, done: boolean): void {
    this.power.value = done ? Math.min(1, this.power.value + seconds / LOOK.wakeSeconds) : 0;
    this.time.value += seconds * (LOOK.calm + (LOOK.lively - LOOK.calm) * this.power.value);
  }

  dispose(): void {
    this.material.dispose();
  }
}
