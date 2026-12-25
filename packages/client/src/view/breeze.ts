import { Vector3 } from "three";
import type { MeshLambertMaterial } from "three";
import data from "../data/breeze.json" with { type: "json" };

/** Seconds. All moving cloth and all fans share it. */
const breezeTime = { value: 0 };

/** Moves all cloth and fans. The wrap keeps the float precise. The cloth jumps once each hour. */
export function stepBreeze(seconds: number): void {
  breezeTime.value = (breezeTime.value + seconds) % 3600;
}

const number = (value: number) => (Number.isInteger(value) ? `${value}.0` : `${value}`);
const { bend, waves, speed, spread, lift } = data.flutter;

/** A streamer stands on its root. Its texture runs from the root (bottom of the picture) to the tip (top). */
const FLUTTER = /* glsl */ `
  float clothUp = clamp(1.0 - uv.y, 0.0, 1.0);
  float clothFree = pow(clothUp, ${number(bend)}) * flutterSize;
  vec2 clothPhase = vec2(dot(position.xz, vec2(${number(spread[0]!)}, ${number(spread[1]!)})), dot(position.zx, vec2(${number(spread[0]!)}, -${number(spread[1]!)})));
  clothPhase += breezeTime * vec2(${number(speed[0]!)}, ${number(speed[1]!)}) - clothUp * ${number(waves)};
  transformed.xz += clothFree * sin(clothPhase);
  transformed.y -= clothFree * ${number(lift)} * (1.0 + sin(clothPhase.x * 0.37 + clothPhase.y * 0.23));
`;

/** Turns around an upright axis. */
const SPIN = /* glsl */ `
  float spinAngle = breezeTime * spinSpeed;
  mat2 spinTurn = mat2(cos(spinAngle), sin(spinAngle), -sin(spinAngle), cos(spinAngle));
  transformed.xz = spinTurn * (transformed.xz - spinPivot.xz) + spinPivot.xz;
`;

/** Lets a material move if it has the property `flutter` or `spin`. A bad value stops the load. Returns true for a moving material. */
export function receiveBreeze(material: MeshLambertMaterial): boolean {
  const { flutter, spin, pivot } = material.userData as Record<string, unknown>;
  if (flutter === undefined && spin === undefined) return false;
  if (flutter !== undefined && spin !== undefined) throw new Error(`The material "${material.name}" has "flutter" and "spin". Use one of them.`);
  const size = flutter ?? spin;
  if (typeof size !== "number" || !Number.isFinite(size)) throw new Error(`The material "${material.name}" needs a number "${flutter === undefined ? "spin" : "flutter"}".`);
  const uniforms: Record<string, { value: unknown }> = { breezeTime };
  if (flutter !== undefined) uniforms.flutterSize = { value: size };
  else {
    if (!Array.isArray(pivot) || pivot.length !== 3 || !pivot.every((part) => typeof part === "number" && Number.isFinite(part))) {
      throw new Error(`The material "${material.name}" needs three numbers "pivot".`);
    }
    uniforms.spinSpeed = { value: size * Math.PI * 2 };
    uniforms.spinPivot = { value: new Vector3(...(pivot as [number, number, number])) };
  }
  const head = flutter !== undefined ? "uniform float flutterSize;" : "uniform float spinSpeed;\nuniform vec3 spinPivot;";
  const base = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    base.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = `uniform float breezeTime;\n${head}\n${shader.vertexShader}`.replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>\n${flutter !== undefined ? FLUTTER : SPIN}`,
    );
  };
  material.customProgramCacheKey = () => `${key} ${flutter !== undefined ? "flutter" : "spin"}`;
  return true;
}
