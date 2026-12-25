// Small differences between the guards of one character (`variety` in look.json): body colors, color shifts, a fade from
// the feet, marks on the skin, and slightly other sizes. All of it comes from the id of the guard, so each player sees
// the same guard. The shader works in the rest pose, so the marks stay on the skin. All guards share one program.
import { hash01 } from "@kit/sim";
import { Color, Vector2, Vector3, Vector4 } from "three";
import type { MeshLambertMaterial } from "three";
import { KINDS, varieties, varietyFaults } from "./varietyData.ts";
import type { Range } from "./varietyData.ts";

const faults = varietyFaults();
if (faults.length) throw new Error(`look.json, ${faults.join("\n")}`);

/** The look of one guard. */
export interface GuardLook {
  readonly height: number;
  readonly head: number;
  /** Changes the material of the body. */
  paint(material: MeshLambertMaterial, build: Build): void;
}

/** Where the body of the model is, in meters in the rest pose: the heights of hips and neck, and the shoulder beside the middle. */
export interface Build {
  readonly hips: number;
  readonly neck: number;
  readonly shoulder: number;
}

/** The own look of a guard, or undefined for a character without `variety`. */
export function guardLook(character: string, id: number): GuardLook | undefined {
  const entry = varieties[character];
  if (!entry) return undefined;
  const roll = (n: number) => hash01(id, 600 + n);
  const either = (n: number, most = 0) => (roll(n) * 2 - 1) * most;
  const pick = (n: number, range: Range | undefined, normal: number) => (range === undefined ? normal : typeof range === "number" ? range : range[0] + (range[1] - range[0]) * roll(n));
  const one = <T>(n: number, list: readonly T[] | undefined): T | undefined => list?.[Math.floor(roll(n) * list.length)];
  const { skin, colors, keepPale = [2, 3], shift = {}, fade, paintGlow, size = {} } = entry;
  // In turn too, but each round of the colors starts at another entry, so a color does not always have the same marks.
  const marks = entry.marks?.[(id + 2 * Math.floor(id / (colors?.length ?? 1))) % entry.marks.length];
  const drawn = marks && marks.kind !== "none" ? marks : undefined;
  const uniforms = {
    // In turn, so neighbors differ.
    ownColor: { value: new Color(colors?.[id % colors.length] ?? "#ffffff") },
    // With no `skin`, black: the shader then multiplies.
    ownSkin: { value: new Color(skin ?? "#000000") },
    ownPale: { value: new Vector2(...keepPale) },
    ownShift: { value: new Vector3((either(2, shift.hueDegrees) * Math.PI) / 180, 1 + either(3, shift.saturation), 1 + either(4, shift.lightness)) },
    ownFade: { value: new Color(one(5, fade?.colors) ?? "#ffffff") },
    ownFadeRange: { value: new Vector3(fade?.fromMeters ?? 0, fade?.toMeters ?? 1, fade ? pick(6, fade.share, 1) : 0) },
    ownMark: { value: new Color(one(7, drawn?.colors) ?? "#ffffff") },
    // The kind, the size, the cover, the share.
    ownMarkForm: { value: new Vector4(KINDS.indexOf(drawn?.kind ?? "none"), pick(8, drawn?.sizeMeters, 0.12), pick(9, drawn?.cover, 0.3), drawn ? pick(10, drawn.share, 0.7) : 0) },
    ownPaintGlow: { value: new Vector4(...new Color(paintGlow?.color ?? "#000000").toArray(), paintGlow?.glow ?? 0) },
    ownGlow: { value: drawn ? pick(11, drawn.glow, 0) : 0 },
    ownPlace: { value: new Vector3(roll(12) * 50, roll(13) * 50, roll(14) * 50) },
    ownBelly: { value: either(15, size.belly) },
  };
  return {
    height: 1 + either(16, size.height),
    head: 1 + either(17, size.head),
    paint(material, { hips, neck, shoulder }) {
      const build = { value: new Vector3(hips, neck, shoulder) };
      const base = material.onBeforeCompile;
      material.onBeforeCompile = (shader, renderer) => {
        base.call(material, shader, renderer);
        Object.assign(shader.uniforms, uniforms, { ownBuild: build });
        shader.vertexShader = `varying vec3 vOwn;\nuniform float ownBelly;\nuniform vec3 ownBuild;\n${shader.vertexShader}`.replace("#include <begin_vertex>", `#include <begin_vertex>\n${BELLY}`);
        shader.fragmentShader = `${HEAD}${shader.fragmentShader}`.replace("#include <map_fragment>", `#include <map_fragment>\n${PAINT}`).replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += ownMark * ownGlow * ownSpot + ownShine;");
      };
      const key = material.customProgramCacheKey();
      material.customProgramCacheKey = () => `${key} variety`;
    },
  };
}

/** The middle of the body gets wider or thinner, without the arms. It moves by the place and not by the normal, so no edge opens. */
const BELLY = `vOwn = position;
{
  float up = (position.y - ownBuild.x) / (ownBuild.y - ownBuild.x), side = abs(position.x) / ownBuild.z;
  float middle = smoothstep(-0.35, 0.09, up) * (1.0 - smoothstep(0.35, 0.79, up)) * (1.0 - smoothstep(1.2, 2.1, side));
  transformed.xz *= 1.0 + ownBelly * middle;
}`;

const HEAD = `varying vec3 vOwn;
uniform vec3 ownColor, ownSkin, ownShift, ownFade, ownFadeRange, ownMark, ownPlace;
uniform vec2 ownPale;
uniform vec4 ownMarkForm, ownPaintGlow;
uniform float ownGlow;
float ownRoll(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float ownNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(ownRoll(i), ownRoll(i + vec3(1, 0, 0)), f.x), mix(ownRoll(i + vec3(0, 1, 0)), ownRoll(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(ownRoll(i + vec3(0, 0, 1)), ownRoll(i + vec3(1, 0, 1)), f.x), mix(ownRoll(i + vec3(0, 1, 1)), ownRoll(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
/* 1 on a mark, 0 beside it. */
float ownMarks(vec3 place) {
  vec3 p = place / ownMarkForm.y + ownPlace;
  float cover = ownMarkForm.z;
  if (ownMarkForm.x < 0.5) return 0.0;
  if (ownMarkForm.x < 1.5) {
    /* One round spot in each cell, at its own place and with its own size. */
    vec3 cell = floor(p);
    float size = (0.15 + 0.35 * ownRoll(cell + 7.0)) * sqrt(cover) * 1.6;
    vec3 middle = 0.5 + (vec3(ownRoll(cell), ownRoll(cell + 3.0), ownRoll(cell + 5.0)) - 0.5) * max(0.0, 1.0 - 2.0 * size);
    return 1.0 - smoothstep(size * 0.8, size, distance(fract(p), middle));
  }
  if (ownMarkForm.x < 2.5) {
    float wave = abs(fract(p.y + 0.5 * ownNoise(p * vec3(1.5, 0.5, 1.5))) - 0.5) * 2.0;
    return 1.0 - smoothstep(cover - 0.08, cover + 0.08, wave);
  }
  float cloud = 0.65 * ownNoise(p) + 0.35 * ownNoise(p * 2.3);
  return smoothstep(0.0, 0.06, cloud - mix(0.75, 0.25, cover));
}
`;

/** Dark texels (eyes, mouth) get no marks. */
const PAINT = `float ownSpot = 0.0;
vec3 ownShine = vec3(0.0);
{
  vec3 skin = diffuseColor.rgb;
  if (ownPaintGlow.w > 0.0) {
    /* Texels in the hue of the glowing paint that are colorful enough: grey skin has a little of each hue. */
    vec3 hue = skin - dot(skin, vec3(0.33333)), want = ownPaintGlow.rgb - dot(ownPaintGlow.rgb, vec3(0.33333));
    float like = smoothstep(0.75, 0.92, dot(hue, want) / max(1e-5, length(hue) * length(want)));
    ownShine = ownPaintGlow.rgb * ownPaintGlow.w * like * smoothstep(0.08, 0.2, length(hue) / max(0.02, max(skin.r, max(skin.g, skin.b)))) * smoothstep(0.02, 0.25, skin.g);
  }
  float bright = dot(skin, vec3(0.2126, 0.7152, 0.0722));
  float own = 1.0 - smoothstep(ownPale.x, ownPale.y, bright);
  vec3 paint = ownColor;
  if (ownSkin.g > 0.0) {
    /* Only texels in the hue of the skin change. The new color takes the place of the painted one. */
    vec3 hue = skin - dot(skin, vec3(0.33333)), skinHue = ownSkin - dot(ownSkin, vec3(0.33333));
    own *= smoothstep(0.35, 0.8, dot(hue, skinHue) / max(1e-5, length(hue) * length(skinHue)));
    paint = ownColor / max(ownSkin, vec3(0.02));
  }
  skin = min(skin * mix(vec3(1.0), paint, own), vec3(1.0));
  float turnCos = cos(ownShift.x), turnSin = sin(ownShift.x);
  vec3 axis = vec3(0.57735), still = skin;
  skin = skin * turnCos + cross(axis, skin) * turnSin + axis * dot(axis, skin) * (1.0 - turnCos);
  skin = max(vec3(0.0), mix(vec3(dot(skin, vec3(0.2126, 0.7152, 0.0722))), skin, ownShift.y)) * ownShift.z;
  /* The random shift is for the skin too, not for a pale belly. */
  if (ownSkin.g > 0.0) skin = mix(still, skin, own);
  float part = clamp((vOwn.y - ownFadeRange.x) / (ownFadeRange.y - ownFadeRange.x), 0.0, 1.0);
  skin *= mix(vec3(1.0), ownFade, part * ownFadeRange.z * (ownSkin.g > 0.0 ? own : 1.0));
  ownSpot = ownMarks(vOwn) * smoothstep(0.01, 0.04, bright);
  skin = mix(skin, ownMark * (0.35 + bright), ownSpot * ownMarkForm.w);
  diffuseColor.rgb = skin;
}`;
