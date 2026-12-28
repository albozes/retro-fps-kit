import { BackSide, Mesh, ShaderMaterial, SphereGeometry, Vector2, Vector3, Vector4 } from "three";
import type { Texture } from "three";

/** `weather` of a sky in sky.json: a round part of the picture that flows slowly, for example a planet or a bank of clouds. */
export interface SkyWeather {
  /** The middle, in degrees. `azimuth` 0 is north, 90 is east. `elevation` 0 is the horizon. */
  azimuth: number;
  elevation: number;
  /** From the middle to the edge, in degrees. The flow gets weaker toward the edge, so the edge itself stays still. */
  radius: number;
  /** How far the picture flows, as a part of the radius. 0.01 is light, 0.04 is a storm. */
  strength: number;
  /** The size of the whirls, as a part of the radius. */
  whirls: number;
  /** One pass of the flow. A long time is slow weather. */
  seconds: number;
  /** Storms that turn, at most 4. Middle and radius in degrees. `turnSeconds`: one full turn at the eye, negative: the other way. */
  storms?: { azimuth: number; elevation: number; radius: number; turnSeconds: number }[];
}

const STORMS = 4;

const VERTEX = /* glsl */ `
varying vec3 vWay;
void main() {
  vWay = position;
  gl_Position = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
uniform sampler2D picture;
uniform vec3 middle, right, up;
uniform float radius, strength, whirls, passes, turn;
// The storms: middle (x, y), radius, all as parts of the big radius, and the angle of one pass.
uniform vec4 storms[${STORMS}];
varying vec3 vWay;
const float PI = 3.14159265;
// Whole numbers: each chip gives the same value for one place. A hash of fractions tore the planet into strips on a Quest.
float hash(vec2 p) {
  uvec2 q = uvec2(ivec2(p));
  uint h = q.x * 374761393u + q.y * 668265263u;
  h = (h ^ (h >> 13)) * 1274126177u;
  return float((h ^ (h >> 16)) & 0xffffu) / 65535.0;
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float hills(vec2 p) {
  return noise(p) + 0.4 * noise(p * 2.3 + 5.7);
}
// Around the hills of a noise, never up or down: whirls without a source. The picture never piles up.
vec2 flow(vec2 p) {
  const float e = 0.05;
  return vec2(hills(p + vec2(0.0, e)) - hills(p - vec2(0.0, e)), hills(p - vec2(e, 0.0)) - hills(p + vec2(e, 0.0))) / (2.0 * e);
}
vec3 look(vec2 p) {
  float far = length(p) * radius;
  vec2 side = p / max(length(p), 1e-5);
  vec3 way = cos(far) * middle + sin(far) * (right * side.x + up * side.y);
  vec2 uv = vec2(fract((atan(way.z, way.x) + turn) / (2.0 * PI) + 0.5), asin(clamp(way.y, -1.0, 1.0)) / PI + 0.5);
  return textureLod(picture, uv, 0.0).rgb;
}
// The place where the picture at p was at this part of the pass: the clouds flow, and the storms turn around their eyes.
vec2 back(vec2 p, vec2 by, float part) {
  vec2 q = p - by * part;
  for (int i = 0; i < ${STORMS}; i += 1) {
    vec4 storm = storms[i];
    if (storm.z <= 0.0) continue;
    vec2 d = q - storm.xy;
    float near = 1.0 - smoothstep(0.3, 1.0, length(d) / storm.z);
    float a = storm.w * near * part;
    q = storm.xy + mat2(cos(a), sin(a), -sin(a), cos(a)) * d;
  }
  return q;
}
void main() {
  vec3 way = normalize(vWay);
  float far = acos(clamp(dot(way, middle), -1.0, 1.0)) / radius;
  if (far > 1.0) discard;
  vec2 p = vec2(dot(way, right), dot(way, up));
  p *= far / max(length(p), 1e-5);
  vec2 by = flow(p / whirls) * strength * (1.0 - smoothstep(0.72, 0.98, far));
  // Two pictures flow one after the other. Each one starts again while the other one shows, so the flow has no end and no jump.
  float time = passes + 0.35 * noise(p * 3.0 + 11.0);
  float a = fract(time), b = fract(time + 0.5);
  gl_FragColor = vec4(mix(look(back(p, by, a - 0.5)), look(back(p, by, b - 0.5)), abs(1.0 - 2.0 * a)), 1.0);
  #include <colorspace_fragment>
}
`;

/** The flowing part of the sky. It lies over the same place of the still picture. `turn`: the turn of the sky (`skyTurn`). */
export class SkyWeatherView {
  readonly mesh: Mesh<SphereGeometry, ShaderMaterial>;
  private readonly seconds: number;

  constructor(weather: SkyWeather, picture: Texture, turn: number) {
    for (const key of ["azimuth", "elevation", "radius", "strength", "whirls", "seconds"] as const)
      if (!Number.isFinite(weather[key])) throw new Error(`"weather" of a sky in sky.json needs the number "${key}".`);
    const [azimuth, elevation, radius] = [weather.azimuth, weather.elevation, weather.radius].map((degrees) => (degrees * Math.PI) / 180) as [number, number, number];
    const middle = new Vector3(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), -Math.cos(azimuth) * Math.cos(elevation));
    const right = new Vector3(Math.cos(azimuth), 0, Math.sin(azimuth));
    this.seconds = weather.seconds;
    const up = right.clone().cross(middle);
    const list = weather.storms ?? [];
    if (list.length > STORMS) throw new Error(`"weather" of a sky in sky.json has ${list.length} storms. At most ${STORMS} work.`);
    const storms = Array.from({ length: STORMS }, (_, i) => {
      const storm = list[i];
      if (!storm) return new Vector4();
      const [east, high] = [(storm.azimuth * Math.PI) / 180, (storm.elevation * Math.PI) / 180] as const;
      const way = new Vector3(Math.sin(east) * Math.cos(high), Math.sin(high), -Math.cos(east) * Math.cos(high));
      const far = way.angleTo(middle) / radius;
      const side = new Vector2(way.dot(right), way.dot(up)).setLength(far);
      return new Vector4(side.x, side.y, storm.radius / weather.radius, (2 * Math.PI * weather.seconds) / storm.turnSeconds);
    });
    this.mesh = new Mesh(
      new SphereGeometry(500, 32, 16),
      new ShaderMaterial({
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        side: BackSide,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
        uniforms: {
          picture: { value: picture }, middle: { value: middle }, right: { value: right }, up: { value: up }, storms: { value: storms },
          radius: { value: radius }, strength: { value: weather.strength }, whirls: { value: weather.whirls }, passes: { value: 0 }, turn: { value: turn },
        },
      }),
    );
    // Behind the moon and the rings.
    this.mesh.renderOrder = -2;
    this.mesh.frustumCulled = false;
    this.mesh.name = "sky_weather";
  }

  update(now: number): void {
    this.mesh.material.uniforms.passes!.value = (now / this.seconds) % 1000;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
