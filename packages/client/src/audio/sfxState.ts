import type { RoomMix } from "./acoustics.ts";

/** A sound that played at a place in the level (see spatial.ts). */
export interface PlacedSound {
  readonly name: string;
  readonly pan: number;
  readonly lowpassHz: number;
}

/** What the tests read about the sound effects (`?debug`). */
export interface SfxState {
  readonly context: AudioContextState;
  readonly gain: number;
  /** Number of clips that are decoded. */
  readonly loaded: number;
  /** The names of the last clips that played, the newest last. */
  readonly played: readonly string[];
  /** The last sounds of other players with their direction at the start, the newest last. */
  readonly placed: readonly PlacedSound[];
  /** The reverb send levels of the room around the listener. */
  readonly room: RoomMix;
  /** The loops of the world that run now. */
  readonly loops: readonly string[];
}
