/**
 * When the loading screen shows. It shows at once when the game needs it, so the hidden level never shows half.
 * Once it shows, it stays at least `minSeconds`, so its fade does not flash.
 * After `longSeconds`, it is a long load: only then does the loading music start. A short load keeps the music that plays.
 */
export class LoadingGate {
  private shownSeconds = 0;
  private readonly minSeconds: number;
  private readonly longSeconds: number;
  visible = false;
  /** True after `longSeconds` of this showing. */
  long = false;

  constructor(minSeconds: number, longSeconds: number) {
    this.minSeconds = minSeconds;
    this.longSeconds = longSeconds;
  }

  /** Seconds since the screen showed. */
  get seconds(): number {
    return this.shownSeconds;
  }

  /** `wanted`: the game screen needs the loading screen now. Gives "show", "long" or "hide" at a change. */
  step(wanted: boolean, seconds: number): "show" | "long" | "hide" | undefined {
    if (!this.visible) {
      if (!wanted) return undefined;
      this.visible = true;
      this.long = false;
      this.shownSeconds = 0;
      return "show";
    }
    this.shownSeconds += seconds;
    if (!wanted && this.shownSeconds >= this.minSeconds) {
      this.visible = false;
      return "hide";
    }
    if (!this.long && this.shownSeconds >= this.longSeconds) {
      this.long = true;
      return "long";
    }
    return undefined;
  }
}
