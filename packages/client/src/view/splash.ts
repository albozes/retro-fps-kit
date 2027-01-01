import { Color, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PlaneGeometry, ShaderMaterial } from "three";
import type { Vector3 } from "three";
import type { Level } from "@kit/sim";
import seaData from "@game/data/view/sea.json" with { type: "json" };
import { random, tierShare } from "./fxShared.ts";
import { WAVE_NOISE } from "./sea.ts";

const { splash } = seaData;

const DROP_VERTEX = /* glsl */ `
attribute vec4 seed;
uniform float age;
uniform vec2 outward;
uniform vec2 upward;
uniform vec2 size;
uniform float gravity;
uniform float ring;
varying vec2 vUv;
varying float vShade;
void main() {
  float turn = seed.x * 6.2831853;
  // The fast drops go up in the middle, the slow ones form a crown.
  float lift = mix(upward.x, upward.y, seed.y * seed.y);
  float out1 = mix(outward.y, outward.x, seed.y) * (0.6 + 0.4 * seed.z);
  vec3 speed = vec3(cos(turn) * out1, lift, sin(turn) * out1);
  vec3 place = vec3(cos(turn), 0.0, sin(turn)) * ring * (1.0 - 0.6 * seed.y) + speed * age;
  place.y -= 0.5 * gravity * age * age;
  float shown = step(0.0, place.y);
  vec4 seen = viewMatrix * modelMatrix * vec4(place, 1.0);
  // A drop is long along its way.
  vec2 way = (viewMatrix * vec4(speed - vec3(0.0, gravity * age, 0.0), 0.0)).xy;
  float fast = length(way);
  vec2 along = fast > 0.01 ? way / fast : vec2(0.0, 1.0);
  float radius = mix(size.x, size.y, seed.w * seed.w) * shown * smoothstep(0.1, 0.5, -seen.z);
  seen.xy += (along * position.y * (1.0 + min(fast * 0.35, 1.6)) + vec2(along.y, -along.x) * position.x) * radius * 2.0;
  vUv = position.xy * 2.0;
  vShade = 0.6 + 0.4 * seed.z;
  gl_Position = projectionMatrix * seen;
}`;

const DROP_FRAGMENT = /* glsl */ `
uniform vec3 color;
uniform float opacity;
varying vec2 vUv;
varying float vShade;
void main() {
  float d = length(vUv);
  if (d > 1.0) discard;
  gl_FragColor = vec4(color * vShade * (1.0 - 0.35 * d), opacity * (1.0 - smoothstep(0.7, 1.0, d)));
  #include <colorspace_fragment>
}`;

const FOAM_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xz * 2.0;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

/** White water at the place of the fall, and two rings that run away from it. */
const FOAM_FRAGMENT = /* glsl */ `
uniform float age;
uniform float seconds;
uniform float meters;
uniform vec3 color;
uniform float opacity;
varying vec2 vUv;
${WAVE_NOISE}
void main() {
  float part = age / seconds;
  float d = length(vUv);
  vec2 rough = slope(vUv * meters * 2.2 + age * 0.5);
  float at = d + (rough.x + rough.y) * 0.03;
  float front = sqrt(part) * 0.9;
  float ring = 1.0 - smoothstep(0.0, 0.05, abs(at - front));
  ring += 0.6 * (1.0 - smoothstep(0.0, 0.04, abs(at - front * 0.62)));
  float patch0 = (1.0 - smoothstep(front * 0.35, front * 0.6, at)) * smoothstep(0.1 + part, 0.5 + part, length(rough) + 0.3);
  float alpha = (ring * 0.7 + patch0 * 0.6) * (1.0 - part) * (1.0 - smoothstep(0.9, 1.0, d)) * opacity;
  gl_FragColor = vec4(color, min(alpha, 1.0));
  #include <colorspace_fragment>
}`;

interface Body {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

interface Burst {
  readonly group: Group;
  readonly drops: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  readonly foam: Mesh<PlaneGeometry, ShaderMaterial>;
  age: number;
}

/** The splash of each body that falls into the deep water of the level. Values: `splash` in sea.json. */
export class Splashes {
  readonly group = new Group();
  private readonly bursts: Burst[];
  private readonly surface: number;
  private next = 0;
  /** The last place of each body. */
  private last = new Map<number, Body>();

  constructor(level: Level) {
    this.surface = level.deepWater!;
    const quad = new PlaneGeometry(1, 1);
    const shared = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const next = random(splash.seed);
    const seeds = new InstancedBufferAttribute(Float32Array.from({ length: splash.drops * 4 }, next), 4);
    this.bursts = Array.from({ length: splash.most }, () => {
      const geometry = new InstancedBufferGeometry();
      geometry.index = quad.index;
      geometry.setAttribute("position", quad.getAttribute("position"));
      geometry.setAttribute("seed", seeds);
      const age = { value: 0 };
      const look = { transparent: true, depthWrite: false } as const;
      const drops = new Mesh(
        geometry,
        new ShaderMaterial({
          name: "splash-drops",
          ...look,
          vertexShader: DROP_VERTEX,
          fragmentShader: DROP_FRAGMENT,
          uniforms: { outward: { value: splash.outward }, upward: { value: splash.upward }, size: { value: splash.radius }, gravity: { value: splash.gravity }, ring: { value: splash.ringMeters }, color: { value: new Color(splash.color) }, opacity: { value: splash.opacity } },
        }),
      );
      const foam = new Mesh(
        shared,
        new ShaderMaterial({
          name: "splash-foam",
          ...look,
          vertexShader: FOAM_VERTEX,
          fragmentShader: FOAM_FRAGMENT,
          uniforms: { seconds: { value: splash.seconds }, meters: { value: splash.foamMeters }, color: { value: new Color(splash.color) }, opacity: { value: splash.opacity } },
        }),
      );
      // One clock for both.
      drops.material.uniforms.age = foam.material.uniforms.age = age;
      foam.scale.setScalar(2 * splash.foamMeters);
      // Just over the water, or the two planes fight for the same pixels.
      foam.position.y = 0.02;
      foam.renderOrder = 2;
      drops.renderOrder = 4;
      drops.frustumCulled = false;
      const group = new Group();
      group.visible = false;
      group.add(foam, drops);
      this.group.add(group);
      return { group, drops, foam, age: Infinity };
    });
  }

  /**
   * One picture. Gives the bodies that hit the water since the last one, for the sound. `head`: of a player in a headset.
   * A splash right at it only sounds: drops and foam at the eyes are unpleasant there.
   */
  update(bodies: readonly Body[], seconds: number, maxParticles: number, head?: Vector3): Body[] {
    if (seconds <= 0) return [];
    const hits = bodies.flatMap((body) => {
      const before = this.last.get(body.id);
      if (!before || before.y < this.surface || body.y >= this.surface || before.y - body.y < splash.fromMetersPerSecond * seconds) return [];
      // The body still moves on under the surface. Without this, the splash of the own player is behind the eye.
      const on = splash.onSeconds / seconds;
      return [{ id: body.id, x: body.x + (body.x - before.x) * on, y: this.surface, z: body.z + (body.z - before.z) * on }];
    });
    this.last = new Map(bodies.map(({ id, x, y, z }) => [id, { id, x, y, z }]));
    for (const burst of this.bursts) {
      burst.age += seconds;
      burst.group.visible = burst.age < splash.seconds;
    }
    for (const { x, z } of hits) {
      if (head && Math.hypot(head.x - x, head.z - z) < splash.headsetClearMeters) continue;
      const burst = this.bursts[this.next]!;
      this.next = (this.next + 1) % this.bursts.length;
      burst.age = 0;
      burst.group.visible = true;
      burst.group.position.set(x, this.surface, z);
      burst.drops.geometry.instanceCount = Math.round(splash.drops * tierShare(maxParticles, splash.minShare));
    }
    for (const burst of this.bursts) if (burst.group.visible) burst.drops.material.uniforms.age!.value = burst.age;
    return hits;
  }
}
