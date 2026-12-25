import type { HitZone } from "@kit/sim";
import rigData from "@game/data/view/rig.json" with { type: "json" };

export interface RigBone {
  readonly name: string;
  readonly parent: string | null;
  /** The hit zone of the joint. The bones `root`, `weapon` and the leaf bones have none. */
  readonly zone: HitZone | null;
}

export type ClipLayer = "base" | "overlay";

export interface RigClip {
  readonly name: string;
  /** A base clip plays alone. An overlay clip plays on top of a base clip. */
  readonly layer: ClipLayer;
  readonly loop: boolean;
  /** The Quaternius clip that the Blender script copies, or a clip of `tools/blender/authored_clips.py`. */
  readonly source: string;
  /** If present, the arms stay in the first frame of this Quaternius clip. */
  readonly arms?: string;
  /** Seconds. If present, the clip plays its start part once and loops only from this time on. */
  readonly loopFrom?: number;
}

/** A looping move of the level actors. Only the character models in `models` have it. */
export interface SceneClip {
  readonly name: string;
  readonly models: readonly string[];
}

/** The shared character rig. `skills/make-character/rig.md` explains it. */
export const rig = rigData as unknown as {
  readonly bones: readonly RigBone[];
  readonly clips: readonly RigClip[];
  readonly sceneClips: readonly SceneClip[];
};

export type ClipName =
  | "idle"
  | "walk"
  | "run"
  | "jump"
  | "death"
  | "crouch_idle"
  | "crouch_walk"
  | "hammer"
  | "fumble"
  | "charge_hammer"
  | "push"
  | "fire"
  | "reload"
  | "hit_head"
  | "hit_body"
  | "hit_limb";
