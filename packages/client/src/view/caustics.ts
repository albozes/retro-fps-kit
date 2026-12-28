import { Color, GLSL3, LinearFilter, LinearMipmapLinearFilter, Mesh, OrthographicCamera, PlaneGeometry, RepeatWrapping, Scene, ShaderMaterial, Vector3, WebGLRenderTarget } from "three";
import type { MeshLambertMaterial, WebGLRenderer } from "three";
import data from "../data/caustics.json" with { type: "json" };

/** A window that throws the light of moving water: a source point behind it, and the rectangle that the light goes through. */
export interface CausticProjector {
  /** Materials with the property `caustics` = this name receive the light. */
  readonly group: string;
  readonly from: Vector3;
  readonly center: Vector3;
  /** From the center of the window to its right edge and to its top edge. */
  readonly right: Vector3;
  readonly up: Vector3;
  readonly color: Color;
  /** The width of one pattern tile on the window, in meters. */
  readonly tile: number;
}

/** Reads the custom properties of an `FX_` empty with fx = "caustics". A bad value stops the load with the object name. */
export function causticProjector(name: string, extras: Record<string, unknown>): CausticProjector {
  const vector = (key: string): Vector3 => {
    const value = extras[key];
    if (!Array.isArray(value) || value.length !== 3 || !value.every((part) => typeof part === "number" && Number.isFinite(part))) {
      throw new Error(`The effect "${name}" needs three numbers "${key}".`);
    }
    return new Vector3(...(value as [number, number, number]));
  };
  const positive = (key: string): number => {
    const value = extras[key];
    if (typeof value !== "number" || !(value > 0) || !Number.isFinite(value)) throw new Error(`The effect "${name}" needs a number "${key}" above 0.`);
    return value;
  };
  const { group, color } = extras;
  if (typeof group !== "string" || !group) throw new Error(`The effect "${name}" needs a text "group".`);
  if (typeof color !== "string" || !/^#[0-9a-fA-F]{6}$/.test(color)) throw new Error(`The effect "${name}" needs a hex "color".`);
  const projector = {
    group,
    from: vector("from"),
    center: vector("center"),
    right: vector("right"),
    up: vector("up"),
    color: new Color(color).multiplyScalar(positive("strength")),
    tile: positive("tile"),
  };
  const normal = projector.right.clone().cross(projector.up).normalize();
  if (Math.abs(normal.dot(projector.center.clone().sub(projector.from))) < 0.01) throw new Error(`The source of the effect "${name}" lies in its window.`);
  return projector;
}

const WAVES = data.waves.list as [number, number, number, number][];
const number = (value: number) => (Number.isInteger(value) ? `${value}.0` : `${value}`);

/**
 * The brightness of light that went through a wavy surface. For each point, the loop finds the place on the surface where
 * its ray came in. The brightness there is 1 / (how much the surface spreads the light): the Jacobian of the bent rays.
 */
const PATTERN = /* glsl */ `
precision highp float;
in vec2 vUv;
out vec4 pattern;
uniform float causticTime;
const float TAU = 6.283185307;
const vec4 WAVES[${WAVES.length}] = vec4[${WAVES.length}](${WAVES.map((wave) => `vec4(${wave.map(number).join(", ")})`).join(", ")});
void surface(vec2 p, out vec2 slope, out vec3 bend) {
  slope = vec2(0.0);
  bend = vec3(0.0);
  for (int i = 0; i < ${WAVES.length}; i += 1) {
    vec2 k = WAVES[i].xy;
    float size = length(k);
    float phase = TAU * dot(k, p) + WAVES[i].w + causticTime * sqrt(size);
    float height = WAVES[i].z / pow(size, 1.5);
    slope -= height * k * sin(phase);
    bend -= height * TAU * cos(phase) * vec3(k.x * k.x, k.y * k.y, k.x * k.y);
  }
}
void main() {
  vec3 depth = vec3(${data.depth.rgb.map(number).join(", ")});
  vec2 p = vUv, slope;
  vec3 bend;
  for (int i = 0; i < 3; i += 1) {
    surface(p, slope, bend);
    p = vUv - depth.g * slope;
  }
  surface(p, slope, bend);
  vec3 spread = abs((1.0 + depth * bend.x) * (1.0 + depth * bend.y) - depth * depth * bend.z * bend.z);
  pattern = vec4(clamp((1.0 / (spread + ${number(data.softness)}) - ${number(data.floor)}) * ${number(data.gain)}, 0.0, 1.0), 1.0);
}
`;

const causticTime = { value: 0 };
const target = new WebGLRenderTarget(data.size, data.size, { depthBuffer: false, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter });
target.texture.wrapS = target.texture.wrapT = RepeatWrapping;
const causticPattern = { value: target.texture };
const pass = new Scene();
pass.add(new Mesh(new PlaneGeometry(2, 2), new ShaderMaterial({
  glslVersion: GLSL3,
  uniforms: { causticTime },
  vertexShader: "out vec2 vUv;\nvoid main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
  fragmentShader: PATTERN,
  depthTest: false,
  depthWrite: false,
})));
const passCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);

/** Moves the water and draws its light pattern. One small pass for each picture, only for a level with caustics. */
export function drawCaustics(renderer: WebGLRenderer, seconds: number): void {
  // The wrap keeps the float precise. The pattern jumps once each hour.
  causticTime.value = (causticTime.value + seconds * data.waves.speed) % 3600;
  const before = renderer.getRenderTarget();
  // In a headset, Three.js would draw this pass with the cameras of the eyes.
  const { enabled } = renderer.xr;
  renderer.xr.enabled = false;
  renderer.setRenderTarget(target);
  renderer.render(pass, passCamera);
  renderer.setRenderTarget(before);
  renderer.xr.enabled = enabled;
}

const RECEIVE_HEAD = (count: number) => /* glsl */ `
uniform sampler2D causticPattern;
uniform vec3 causticFrom[${count}];
uniform vec3 causticCenter[${count}];
uniform vec3 causticRight[${count}];
uniform vec3 causticUp[${count}];
uniform vec3 causticColor[${count}];
uniform float causticTile[${count}];
varying vec3 vCausticPosition;
vec3 causticLight(vec3 normal) {
  vec3 sum = vec3(0.0);
  float footprint = length(fwidth(vCausticPosition));
  for (int i = 0; i < ${count}; i += 1) {
    vec3 ray = vCausticPosition - causticFrom[i];
    vec3 axis = cross(causticRight[i], causticUp[i]);
    // The part of the way from the source to this point where the ray goes through the window.
    float part = dot(causticCenter[i] - causticFrom[i], axis) / dot(ray, axis);
    float facing = dot(normal, -normalize(ray));
    if (part <= 0.0 || part >= 1.0 || facing <= 0.0) continue;
    vec3 hit = causticFrom[i] + ray * part - causticCenter[i];
    float wide = length(causticRight[i]), high = length(causticUp[i]);
    vec2 place = vec2(dot(hit, causticRight[i]) / wide, dot(hit, causticUp[i]) / high);
    vec2 inside = 1.0 - abs(place) / vec2(wide, high);
    if (min(inside.x, inside.y) <= 0.0) continue;
    float edge = mix(${number(data.edge.far)}, ${number(data.edge.near)}, part);
    float patchLight = smoothstep(0.0, edge, inside.x) * smoothstep(0.0, edge, inside.y);
    // The mip level by hand: the branch above makes the automatic one wrong at the border.
    float level = log2(max(1.0, footprint * part / causticTile[i] * ${number(data.size)} * 0.5));
    sum += causticColor[i] * textureLod(causticPattern, place / causticTile[i], level).rgb * patchLight * facing * pow(part, ${number(data.fade.power)});
  }
  return sum;
}
`;

/** The projectors of one level part, by group. The materials read them when the game draws them the first time. */
export class Caustics {
  private readonly projectors = new Map<string, CausticProjector[]>();
  private readonly receivers = new Map<string, string>();

  get count(): number {
    return [...this.projectors.values()].reduce((sum, list) => sum + list.length, 0);
  }

  add(projector: CausticProjector): void {
    this.projectors.set(projector.group, [...(this.projectors.get(projector.group) ?? []), projector]);
  }

  /** Lets a material receive the light of a group, on top of its other lights. */
  receive(material: MeshLambertMaterial, group: string): void {
    this.receivers.set(group, material.name);
    const base = material.onBeforeCompile;
    const key = material.customProgramCacheKey();
    const list = () => this.projectors.get(group) ?? [];
    material.onBeforeCompile = (shader, renderer) => {
      base.call(material, shader, renderer);
      const all = list();
      const uniform = <T>(read: (projector: CausticProjector) => T) => ({ value: all.map(read) });
      Object.assign(shader.uniforms, {
        causticPattern,
        causticFrom: uniform((p) => p.from),
        causticCenter: uniform((p) => p.center),
        causticRight: uniform((p) => p.right),
        causticUp: uniform((p) => p.up),
        causticColor: uniform((p) => new Vector3(p.color.r, p.color.g, p.color.b)),
        causticTile: uniform((p) => p.tile),
      });
      shader.vertexShader = `varying vec3 vCausticPosition;\n${shader.vertexShader}`.replace(
        "#include <project_vertex>",
        "#include <project_vertex>\nvCausticPosition = (modelMatrix * vec4(transformed, 1.0)).xyz;",
      );
      shader.fragmentShader = shader.fragmentShader
        .replace("void main() {", `${RECEIVE_HEAD(all.length)}\nvoid main() {`)
        .replace(
          "#include <lights_fragment_end>",
          "#include <lights_fragment_end>\nreflectedLight.directDiffuse += causticLight(inverseTransformDirection(normal, viewMatrix)) * BRDF_Lambert(diffuseColor.rgb);",
        );
    };
    material.customProgramCacheKey = () => `${key} caustics ${list().length}`;
  }

  /** A material without a projector is a mistake in the level file. */
  check(): void {
    for (const [group, name] of this.receivers) {
      if (!this.projectors.has(group)) throw new Error(`The material "${name}" needs an FX_ object with fx = "caustics" and group = "${group}".`);
    }
  }
}
