import { BackSide, Color, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PlaneGeometry, ShaderMaterial, Vector3 } from "three";
import type { Fog, PerspectiveCamera, WebGLRenderer } from "three";
import { TICK_RATE, raycastLevel } from "@kit/sim";
import type { Level, PlayerState, Vec3 } from "@kit/sim";
import seaData from "@game/data/view/sea.json" with { type: "json" };
import world from "@game/data/world.json" with { type: "json" };
import { random, tierShare } from "./fxShared.ts";
import { WAVE_NOISE } from "./sea.ts";
import type { Sea } from "./sea.ts";
import { waterTime } from "./water.ts";

const { under } = seaData;
const { sink, bubbles } = under;
const DEGREES = Math.PI / 180;
/** The ceiling of the water reaches this many sight lengths. Farther away, the murk hides it. */
const CEILING_SIGHTS = 8;

/**
 * True for a player who goes down in the deep water. The sim kills each body at this depth (`drown` in simulation.ts),
 * so a player who was shot is never there. It needs no event and no answer of the server: the view goes under at once,
 * and a lost event cannot break it.
 */
export function isDrowned(level: Pick<Level, "deepWater">, player: Pick<PlayerState, "y">): boolean {
  return level.deepWater !== undefined && player.y <= level.deepWater - world.drownDepthMeters;
}

/** How far the eye has sunk after this time, in meters: the water slows the fall down, pulls the eye under, and then it sinks slowly. */
export function sunkMeters(seconds: number): number {
  return sink.plungeMeters * (1 - Math.exp(-((seconds / sink.plungeSeconds) ** sink.plungeEase))) + sink.metersPerSecond * seconds;
}

/** The free way straight down from the eye, in meters. The rays at the sides keep the picture out of a ledge. */
export function freeDepth(level: Level, [x, y, z]: Vec3, range: number): number {
  const side = sink.clearMeters;
  const ways = [[0, 0], [side, 0], [-side, 0], [0, side], [0, -side]].map(([dx, dz]) => raycastLevel(level, [x + dx!, y, z + dz!], [0, -1, 0], range + side) ?? Infinity);
  // A ray that starts in a wall beside the player says nothing about the way down.
  return Math.max(0, Math.min(range, ...ways.filter((way, i) => i === 0 || way > 0).map((way) => way - side)));
}

const smooth = (from: number, to: number, value: number) => {
  const part = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return part * part * (3 - 2 * part);
};

const CEILING_VERTEX = /* glsl */ `
varying vec3 vPlace;
void main() {
  vec4 place = modelMatrix * vec4(position, 1.0);
  vPlace = place.xyz;
  gl_Position = projectionMatrix * viewMatrix * place;
}`;

/** The surface from below: a bright round window over the eye, and the lamps of the level in it, broken by the waves. */
const CEILING_FRAGMENT = /* glsl */ `
uniform float time;
uniform vec3 murk;
uniform vec3 light;
uniform float sight;
uniform float spotMeters;
uniform vec3 moonDirection;
uniform vec3 moonColor;
uniform vec4 lampPlace[LAMPS];
uniform vec3 lampColor[LAMPS];
uniform float lampStrength;
uniform float lampFarMeters;
varying vec3 vPlace;
${WAVE_NOISE}
/** The light from above bends at the surface. This is where it comes in, from the place over the eye. */
vec2 entry(vec2 flatWay, float rise, float depth) {
  float across = length(flatWay);
  float bent = across / length(vec2(across, rise)) / 1.33;
  return flatWay / max(across, 0.001) * depth * bent / sqrt(1.0 - bent * bent);
}
void main() {
  vec3 way = vPlace - cameraPosition;
  float far = length(way);
  vec3 ray = way / far;
  float depth = max(way.y, 0.02);
  vec2 wave = slope(vPlace.xz * 0.9 + vec2(0.5, 0.3) * time) * 0.5 + slope(vPlace.xz * 2.7 - vec2(0.6, 0.8) * time) * 0.35;
  float up = ray.y + dot(wave, ray.xz) * 0.3;
  float window = smoothstep(0.42, 0.9, up);
  vec3 color = mix(murk * 1.25, light, window);
  // The crests of the waves catch the light.
  color += light * smoothstep(0.35, 0.95, length(wave)) * (0.25 + 0.9 * window);
  vec2 from = way.xz + wave * min(depth, 1.2) * 0.55;
  for (int i = 0; i < LAMPS; i++) {
    if (lampPlace[i].w <= 0.0) continue;
    vec2 flatWay = lampPlace[i].xz - cameraPosition.xz;
    float near = 1.0 - smoothstep(0.0, lampFarMeters, length(flatWay));
    vec2 off = from - entry(flatWay, max(lampPlace[i].y - cameraPosition.y, 0.1), depth);
    color += lampColor[i] * lampPlace[i].w * lampStrength * near * exp(-dot(off, off) / (spotMeters * spotMeters));
  }
  vec2 off = from - entry(moonDirection.xz, max(moonDirection.y, 0.05), depth);
  color += moonColor * exp(-dot(off, off) / (spotMeters * spotMeters * 1.5));
  gl_FragColor = vec4(mix(murk, color, exp(-max(far - depth * 0.5, 0.0) / sight)), 1.0);
  #include <colorspace_fragment>
}`;

const BUBBLE_VERTEX = /* glsl */ `
attribute vec4 seed;    // three shares of the place, and the size
attribute float early;  // 1: a bubble of the fall, near the eye, that goes up at once
uniform float age;
uniform float surface;
uniform vec3 middle;
uniform vec3 spread;    // to the sides, up and down, of the bubbles of the fall
uniform vec2 size;
uniform vec2 speed;
uniform float burstSeconds;
varying vec2 vUv;
varying float vShown;
void main() {
  float rise = mix(speed.x, speed.y, seed.w);
  vec3 place;
  place.xz = middle.xz + (seed.xy * 2.0 - 1.0) * mix(spread.x, spread.z, early);
  place.xz += vec2(sin(age * 5.0 + seed.z * 40.0), cos(age * 4.2 + seed.x * 40.0)) * 0.05;
  float all = spread.y * 2.0;
  float loop = cameraPosition.y - spread.y + mod(seed.z * all + age * rise - cameraPosition.y, all);
  float burst = cameraPosition.y - 0.7 + seed.z * 0.9 + age * rise * 1.6;
  place.y = mix(loop, burst, early);
  vShown = mix(smoothstep(0.1, 0.8, age), 1.0 - smoothstep(burstSeconds * 0.5, burstSeconds, age), early);
  // A bubble ends at the surface. One right at the eye would fill the picture.
  float radius = mix(size.x, size.y, seed.w * seed.w) * step(place.y, surface - 0.03);
  vec4 seen = viewMatrix * vec4(place, 1.0);
  radius *= smoothstep(0.15, 0.5, -seen.z);
  seen.xy += position.xy * radius * 2.0 * vec2(1.0 + 0.12 * sin(age * 9.0 + seed.y * 30.0), 1.0);
  vUv = position.xy * 2.0;
  gl_Position = projectionMatrix * seen;
}`;

const BUBBLE_FRAGMENT = /* glsl */ `
uniform vec3 color;
uniform float opacity;
varying vec2 vUv;
varying float vShown;
void main() {
  float d = length(vUv);
  float rim = smoothstep(0.55, 0.85, d) * (1.0 - smoothstep(0.9, 1.0, d));
  float glint = 1.0 - smoothstep(0.1, 0.26, length(vUv - vec2(-0.34, 0.38)));
  float fill = (1.0 - smoothstep(0.9, 1.0, d)) * 0.14;
  gl_FragColor = vec4(color, min(1.0, rim + glint + fill) * opacity * vShown);
  #include <colorspace_fragment>
}`;

const LENS_VERTEX = /* glsl */ `
varying vec2 vScreen;
varying vec3 vRay;
void main() {
  vScreen = position.xy * 2.0;
  vec4 far = inverse(projectionMatrix) * vec4(vScreen, 1.0, 1.0);
  vRay = transpose(mat3(viewMatrix)) * (far.xyz / far.w);
  gl_Position = vec4(vScreen, 0.0, 1.0);
}`;

/** The water on the picture: the line of the surface while the eye goes under, the foam of the fall, and the dark. */
const LENS_FRAGMENT = /* glsl */ `
uniform float time;
uniform float above;      // the eye over the surface, in meters
uniform float lensMeters;
uniform float foam;
uniform float foamShare;
uniform float dark;
uniform float tint;       // headset: an even color and nothing that moves
uniform float edge;
uniform vec3 murk;
uniform vec3 foamColor;
uniform vec3 darkColor;
varying vec2 vScreen;
varying vec3 vRay;
${WAVE_NOISE}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
/** Round balls of foam that shrink and vanish when "most" goes to 0. */
float foamLayer(vec2 p, float most) {
  vec2 cell = floor(p);
  float shown = 0.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) {
    vec2 at = cell + vec2(x, y);
    float size = min(most * (0.25 + 0.75 * hash(at + 3.7)), 1.2);
    float away = length(at + 0.25 + 0.5 * vec2(hash(at), hash(at + 9.1)) - p);
    // The edge of a ball is brighter than its middle.
    shown = max(shown, (1.0 - smoothstep(size * 0.8, size, away)) * (0.55 + 0.45 * smoothstep(size * 0.3, size * 0.85, away)) * step(0.06, size));
  }
  return shown;
}
/** Puts a layer over the others. */
vec4 over(vec4 under, vec3 color, float share) {
  float all = share + under.a * (1.0 - share);
  return vec4(mix(under.rgb * under.a, color, share) / max(all, 0.0001), all);
}
void main() {
  vec4 color = vec4(murk, 0.0);
  if (tint > 0.0) color = vec4(murk, tint);
  else {
    vec3 ray = normalize(vRay);
    float wave = (noise(vec2(vScreen.x * 2.2 + time * 1.9, time * 1.3)) - 0.5) * 0.09 + (noise(vec2(vScreen.x * 7.0 - time * 3.0, 4.0)) - 0.5) * 0.03;
    float over0 = above + ray.y * lensMeters + wave;
    float below = 1.0 - smoothstep(-0.008, 0.008, over0);
    float scene = step(above, -lensMeters);
    color.a = below * (1.0 - scene) * 0.94;
    color = over(color, foamColor, (1.0 - smoothstep(0.0, 0.035, abs(over0 + 0.012))) * (1.0 - scene) * 0.85);
    // The white water of the fall: cells that go up and break.
    vec2 at = vScreen * vec2(1.7, 1.0);
    float white = max(foamLayer(at * 2.6 - vec2(0.3, time * 1.6), foam * 1.25), foamLayer(at * 5.5 + vec2(7.0, -time * 3.4), foam) * 0.85);
    white = max(white, foamLayer(at * 11.0 + vec2(3.0, -time * 7.0), foam * 0.85) * 0.7);
    color = over(color, foamColor, white * below * foamShare);
    color = over(color, darkColor, scene * edge * smoothstep(0.45, 1.5, length(vScreen * vec2(0.9, 1.0) - vec2(0.0, 0.25))));
  }
  color = over(color, darkColor, dark);
  gl_FragColor = color;
  #include <colorspace_fragment>
}`;

/** The own player drowns: the eye goes under, sinks and looks up to the lights, until the dark. Values: `under` in sea.json. */
export class Drowning {
  readonly group = new Group();
  private readonly ceiling: Mesh<PlaneGeometry, ShaderMaterial>;
  private readonly bubbles: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly lens: Mesh<PlaneGeometry, ShaderMaterial>;
  private readonly murk = new Color(under.murk);
  private readonly level: Level;
  private readonly surface: number;
  /** The time under water. Undefined: the player is not drowned. */
  private seconds: number | undefined;
  private start: { eye: Vector3; pitch: number; free: number } | undefined;

  constructor(level: Level, sea: Sea) {
    this.level = level;
    this.surface = level.deepWater!;
    const { lampPlace, lampColor } = sea.mesh.material.uniforms;
    const size = 2 * under.sightMeters * CEILING_SIGHTS;
    this.ceiling = new Mesh(
      new PlaneGeometry(size, size).rotateX(-Math.PI / 2),
      new ShaderMaterial({
        name: "sea-from-below",
        side: BackSide,
        defines: { ...sea.mesh.material.defines },
        vertexShader: CEILING_VERTEX,
        fragmentShader: CEILING_FRAGMENT,
        uniforms: {
          murk: { value: this.murk },
          light: { value: new Color(under.light) },
          sight: { value: under.sightMeters },
          spotMeters: { value: under.spotMeters },
          moonDirection: sea.mesh.material.uniforms.moonDirection!,
          moonColor: sea.mesh.material.uniforms.moonColor!,
          lampPlace: lampPlace!,
          lampColor: lampColor!,
          lampStrength: { value: under.lampStrength },
          lampFarMeters: { value: under.lampFarMeters },
        },
      }),
    );
    const next = random(bubbles.seed);
    const count = bubbles.count + bubbles.burstCount;
    const quad = new PlaneGeometry(1, 1);
    const geometry = new InstancedBufferGeometry();
    geometry.index = quad.index;
    geometry.setAttribute("position", quad.getAttribute("position"));
    geometry.setAttribute("seed", new InstancedBufferAttribute(Float32Array.from({ length: count * 4 }, next), 4));
    // The bubbles of the fall come first, so a low picture quality keeps them.
    geometry.setAttribute("early", new InstancedBufferAttribute(Float32Array.from({ length: count }, (_, i) => (i < bubbles.burstCount ? 1 : 0)), 1));
    this.bubbles = new Mesh(
      geometry,
      new ShaderMaterial({
        name: "bubbles",
        transparent: true,
        depthWrite: false,
        vertexShader: BUBBLE_VERTEX,
        fragmentShader: BUBBLE_FRAGMENT,
        uniforms: {
          age: { value: 0 },
          surface: { value: this.surface },
          middle: { value: new Vector3() },
          spread: { value: new Vector3(bubbles.sideMeters, bubbles.heightMeters, bubbles.burstMeters) },
          size: { value: bubbles.radius },
          speed: { value: bubbles.speed },
          burstSeconds: { value: bubbles.burstSeconds },
          color: { value: new Color(under.foam) },
          opacity: { value: bubbles.opacity },
        },
      }),
    );
    this.bubbles.renderOrder = 5;
    this.lens = new Mesh(
      new PlaneGeometry(1, 1),
      new ShaderMaterial({
        name: "water-lens",
        transparent: true,
        depthTest: false,
        depthWrite: false,
        vertexShader: LENS_VERTEX,
        fragmentShader: LENS_FRAGMENT,
        uniforms: {
          above: { value: 1 },
          lensMeters: { value: under.lensMeters },
          foam: { value: 0 },
          foamShare: { value: under.foamShare },
          dark: { value: 0 },
          tint: { value: 0 },
          edge: { value: under.edge },
          murk: { value: this.murk },
          foamColor: { value: new Color(under.foam) },
          darkColor: { value: new Color(under.dark) },
        },
      }),
    );
    // Over the level, under the messages of the headset.
    this.lens.renderOrder = 997;
    for (const { material } of [this.ceiling, this.bubbles, this.lens]) material.uniforms.time = waterTime;
    for (const mesh of [this.ceiling, this.bubbles, this.lens]) {
      mesh.frustumCulled = false;
      mesh.visible = false;
    }
    this.group.add(this.ceiling, this.bubbles, this.lens);
  }

  get active(): boolean {
    return this.seconds !== undefined;
  }

  /** The whole picture is under water. */
  get submerged(): boolean {
    return this.ceiling.visible;
  }

  /**
   * One picture. `player`: the own player while it is drowned. Undefined: all of it ends at once. `seconds`: 0 while the
   * match stands still. `flat`: false in a headset. There the camera belongs to the head, so only the color and the dark show.
   */
  update(player: Pick<PlayerState, "alive" | "respawnTicks"> | undefined, eye: Vec3, pitch: number, seconds: number, flat: boolean, maxParticles: number): void {
    if (!player) {
      this.seconds = this.start = undefined;
      this.ceiling.visible = this.bubbles.visible = this.lens.visible = false;
      return;
    }
    this.seconds = (this.seconds ?? 0) + seconds;
    this.start ??= { eye: new Vector3(...eye), pitch, free: freeDepth(this.level, eye, sink.deepestMeters) };
    const time = this.seconds;
    const { dark, tint, foam } = this.lens.material.uniforms;
    // The dark comes before the respawn, also when that is very soon. A long wait does not keep the player in the murk.
    const left = player.alive ? Infinity : player.respawnTicks / TICK_RATE - under.darkHoldSeconds;
    dark!.value = Math.max(1 - smooth(0, under.darkSeconds, left), smooth(under.darkFromSeconds, under.darkFromSeconds + under.darkSeconds, time));
    tint!.value = flat ? 0 : under.headsetTint * smooth(0, under.headsetTintSeconds, time);
    foam!.value = 1 - smooth(0, under.foamSeconds, time);
    this.lens.visible = true;
    this.bubbles.visible = flat;
    this.bubbles.geometry.instanceCount = bubbles.burstCount + Math.round(bubbles.count * tierShare(maxParticles, bubbles.minShare));
    this.bubbles.material.uniforms.age!.value = time;
  }

  /** Puts the camera of a drowned player. It only goes straight down, and stops over the ground. */
  placeCamera(camera: PerspectiveCamera, yaw: number): void {
    const { eye, pitch, free } = this.start!;
    const time = this.seconds!;
    camera.position.copy(eye);
    camera.position.y -= Math.min(free, sunkMeters(time));
    const turn = smooth(0, sink.lookUpSeconds, time);
    const sway = (degrees: number, hertz: number, phase: number) => turn * degrees * DEGREES * Math.sin(time * hertz * 2 * Math.PI + phase);
    const up = Math.max(pitch, sink.lookUpDegrees * DEGREES);
    camera.rotation.set(
      pitch + (up - pitch) * turn + sway(sink.swayDegrees[0]!, sink.swayHertz[0]!, 0),
      yaw + sway(sink.swayDegrees[1]!, sink.swayHertz[1]!, 1),
      sway(sink.swayDegrees[2]!, sink.swayHertz[2]!, 0),
    );
    const above = camera.position.y - this.surface;
    this.lens.material.uniforms.above!.value = above;
    this.ceiling.visible = above < -under.lensMeters;
    this.ceiling.position.set(camera.position.x, this.surface, camera.position.z);
    // Most bubbles are in front of the eye, where the player looks.
    (this.bubbles.material.uniforms.middle!.value as Vector3).set(eye.x - Math.sin(yaw) * bubbles.aheadMeters, 0, eye.z - Math.cos(yaw) * bubbles.aheadMeters);
  }

  /** Draws the level with the short sight under water. The air of the level is the same as before after it. */
  render(renderer: WebGLRenderer, fog: Fog, draw: () => void): void {
    const [color, near, far] = [fog.color.clone(), fog.near, fog.far];
    const clear = renderer.getClearColor(new Color());
    const alpha = renderer.getClearAlpha();
    fog.color.copy(this.murk);
    fog.near = 0;
    fog.far = under.sightMeters * under.fogSights;
    renderer.setClearColor(this.murk, 1);
    renderer.clear();
    draw();
    renderer.setClearColor(clear, alpha);
    fog.color.copy(color);
    [fog.near, fog.far] = [near, far];
  }
}
