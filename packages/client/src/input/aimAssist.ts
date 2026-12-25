import { clamp, wrapAngle } from "@kit/sim";
import type { Vec3 } from "@kit/sim";
import tuning from "../data/input.json" with { type: "json" };

/** Aim assist ignores a target farther than this (level distance, m). */
export const aimAssistRange = tuning.aimAssist.range;

export type InputType = keyof typeof tuning.aimAssist.byInput;
/** The aim assist setting. "auto" takes the values of the input type. The other levels apply to each input type. */
export type AimAssistLevel = keyof typeof tuning.aimAssist.levels;

interface AssistValues {
  readonly coneDegrees: number;
  readonly slowdown: number;
  readonly pullDegreesPerSecond: number;
  /** The share of the movement of the target across the view that the aim makes with it. */
  readonly follow: number;
}

export function isAimAssistLevel(value: unknown): value is AimAssistLevel {
  return typeof value === "string" && Object.hasOwn(tuning.aimAssist.levels, value);
}

function assistValues(inputType: InputType, level: AimAssistLevel): AssistValues {
  const chosen = tuning.aimAssist.levels[level];
  const own = tuning.aimAssist.byInput[inputType];
  return "coneDegrees" in chosen ? { ...chosen, follow: own.follow * chosen.followShare } : own;
}

export interface Look {
  readonly yaw: number;
  readonly pitch: number;
}

export interface AimTarget {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** The turn of the line from the eye to the target since the last frame (`createTargetTracker`), in radians. */
  readonly turn?: Look;
}

/**
 * Measures how each target moves across the view, from the movement of the target and of the player. A target that
 * the player did not see in the last frame has no turn.
 */
export function createTargetTracker(): <T extends AimTarget & { readonly id: number }>(eye: Vec3, targets: readonly T[]) => (T & { readonly turn?: Look })[] {
  let last = new Map<number, Look>();
  return (eye, targets) => {
    const seen = new Map<number, Look>();
    const tracked = targets.map((target) => {
      const [x, z] = [target.x - eye[0], target.z - eye[2]];
      const line = { yaw: Math.atan2(-x, -z), pitch: Math.atan2(target.y + tuning.aimAssist.lowHeight - eye[1], Math.hypot(x, z)) };
      const before = last.get(target.id);
      seen.set(target.id, line);
      return before ? { ...target, turn: { yaw: wrapAngle(line.yaw - before.yaw), pitch: line.pitch - before.pitch } } : target;
    });
    last = seen;
    return tracked;
  };
}

export interface AimAssistQuery {
  readonly look: Look;
  /** The change that the player asks for in this frame. */
  readonly change: Look;
  readonly eye: Vec3;
  /** Feet positions of the targets that the player can see. */
  readonly targets: readonly AimTarget[];
  readonly inputType: InputType;
  /** The setting of the player. Without it, "auto". */
  readonly level?: AimAssistLevel;
  /** `true` when the player moves, looks or fires. The pull never aims for a player that does nothing. */
  readonly active: boolean;
  readonly seconds: number;
}

const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** Gives the new look direction. Near a target, it slows the look speed, pulls a little and goes along with a target that moves. */
export function applyAimAssist(query: AimAssistQuery): Look {
  const { look, change, eye, inputType, active, seconds } = query;
  const settings = assistValues(inputType, query.level ?? "auto");
  const cone = radians(settings.coneDegrees);
  if (cone <= 0) return { yaw: look.yaw + change.yaw, pitch: look.pitch + change.pitch };

  let nearest: { yaw: number; pitch: number; angle: number; turn: Look | undefined } | undefined;
  for (const target of query.targets) {
    const x = target.x - eye[0];
    const z = target.z - eye[2];
    const distance = Math.hypot(x, z);
    if (distance > aimAssistRange || distance < 0.5) continue;
    const yaw = wrapAngle(Math.atan2(-x, -z) - look.yaw);
    const low = Math.atan2(target.y + tuning.aimAssist.lowHeight - eye[1], distance);
    const high = Math.atan2(target.y + tuning.aimAssist.highHeight - eye[1], distance);
    // Inside the height of the target there is no vertical pull. The player selects head or body.
    const pitch = clamp(look.pitch, low, high) - look.pitch;
    const angle = Math.hypot(yaw * Math.cos(look.pitch), pitch);
    if (angle < cone && angle < (nearest?.angle ?? Infinity)) nearest = { yaw, pitch, angle, turn: target.turn };
  }

  if (!nearest) return { yaw: look.yaw + change.yaw, pitch: look.pitch + change.pitch };
  const strength = 1 - nearest.angle / cone;
  const speed = 1 - settings.slowdown * strength;
  let { yaw, pitch } = { yaw: look.yaw + change.yaw * speed, pitch: look.pitch + change.pitch * speed };
  if (active && nearest.angle > 1e-6) {
    const pull = Math.min(1, (radians(settings.pullDegreesPerSecond) * strength * seconds) / nearest.angle);
    yaw += nearest.yaw * pull;
    pitch += nearest.pitch * pull;
  }
  if (active && nearest.turn && settings.follow > 0) {
    // The inner half of the cone follows fully, so the aim does not lag behind a runner.
    const limit = radians(tuning.aimAssist.followMaxDegreesPerSecond) * seconds;
    const share = Math.min(1, settings.follow) * Math.min(1, 2 * strength);
    yaw += clamp(nearest.turn.yaw, -limit, limit) * share;
    pitch += clamp(nearest.turn.pitch, -limit, limit) * share;
  }
  return { yaw, pitch };
}
