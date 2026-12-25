import type { SceneFile } from "./shot.ts";

/** The types between the render page (page.ts) and the render tool. No imports of the 3D view here. */

/** A sound of a shot, for the audio mix. Seconds from the first frame of the shot. */
export interface Cue {
  readonly seconds: number;
  readonly kind: "shot" | "reload" | "step" | "spot" | "hurt" | "death" | "ownHurt" | "photo" | "impact" | "print" | "special" | "logo";
  readonly person: string;
  readonly weapon?: string;
  /** Meters from the camera. */
  readonly distance: number;
  /** -1 is left, 1 is right. */
  readonly pan: number;
  /** The speed of the action at this moment (slow motion lowers the pitch). */
  readonly speed: number;
}

/** The look of a render, as the settings of the game (`Picture` in view/gameView.ts). */
export interface Look {
  readonly quality: "low" | "medium" | "high";
  readonly retro: boolean;
  readonly flashes: string;
}

/** A clip without a scene, for example an ending with the logo. The game makes it (cards.ts). */
export interface Card {
  readonly card: string;
  readonly seconds: number;
  readonly [option: string]: unknown;
}

export interface CinemaPage {
  /** Prepares a shot of a scene. It gives the number of frames. */
  shot(scene: SceneFile, name: string, options: { fps: number; look: Look; hud?: boolean }): Promise<{ frames: number; width: number; height: number }>;
  /** Prepares a card. */
  card(card: Card, options: { fps: number }): Promise<{ frames: number; width: number; height: number }>;
  /**
   * Draws the frames `from` to `to` (not included) and posts them to `address` as one H.264 stream. The video chip of
   * the Mac makes it, so this runs at about the speed of the game. A small picture (retro mode) grows with hard pixels.
   * `fadeIn` and `fadeOut`: frames from black and to black.
   */
  stream(from: number, to: number, address: string, video: { width: number; height: number; fps: number; bitrate: number; fadeIn?: number; fadeOut?: number }): Promise<void>;
  /** Plays the action of the first `frames` frames without a picture. Call it before `stream` or `render` starts later. */
  skip(frames: number): void;
  /** Draws the frames `from` to `to` (not included) and posts the pixels of each to `address`. */
  render(from: number, to: number, address: string): Promise<void>;
  /** Plays a shot in real time with the function that the game uses (`playShot`). It gives the speed and the state hash at the last tick. */
  live(scene: SceneFile, name: string, look: Look): Promise<{ seconds: number; length: number; frames: number; slowest: number; hash: number; tick: number }>;
  /** The sounds, and the state hash of the action at its last tick. */
  result(): { cues: Cue[]; hash: number; tick: number };
}
