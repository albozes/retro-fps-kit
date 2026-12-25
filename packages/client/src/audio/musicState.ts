/** What the browser tests and the debug flag can read. */
export interface MusicState {
  readonly context: AudioContextState;
  /** Output gain. 0 in a browser under test automation. */
  readonly gain: number;
  readonly groups: readonly string[];
  readonly wanted?: string;
  readonly track?: string;
  readonly loopStart?: number;
  readonly loopEnd?: number;
  /** Play position in the buffer, in seconds. */
  readonly position?: number;
  readonly error?: string;
  /** How the last track change happened. */
  readonly transition?: "cut" | "fade";
  /** Each track load, in the order they finished. */
  readonly loads: readonly MusicLoad[];
}

/** Times of one track load, in ms. */
export interface MusicLoad {
  readonly track: string;
  /** Page time of the request. */
  readonly requested: number;
  readonly fetch: number;
  readonly decode: number;
  /** Loop search in the worker and the blend. Missing while the search runs. */
  readonly search?: number;
}
