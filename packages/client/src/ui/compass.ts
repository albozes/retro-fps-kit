// A compass to one place, for example to a thing that the player cannot find. It hangs under the objective line of the HUD.
import { mapPlace } from "./guardFinderRules.ts";

const DIAL = `<svg viewBox="-32 -32 64 64" aria-hidden="true">
  <circle class="compass-ring" r="29" />
  <circle class="compass-face" r="23" />
  <path class="compass-ticks" d="M0-22v5M0 22v-5M-22 0h5M22 0h-5" />
  <g class="compass-needle"><path class="compass-tail" d="M-6 0 0 19 6 0Z" /><path class="compass-tip" d="M-6 0 0-21 6 0Z" /><circle r="2.6" /></g>
</svg>`;

export interface CompassPlace {
  readonly x: number;
  readonly z: number;
  /** The text beside the dial, for example the distance. */
  readonly text: string;
  /** For a screen reader. */
  readonly label: string;
}

export class Compass {
  private readonly box = document.createElement("div");
  private readonly needle: SVGGElement;
  private readonly distance = document.createElement("span");

  /** `after`: the HUD element over the compass. */
  constructor(after: HTMLElement) {
    this.box.className = "compass";
    this.box.hidden = true;
    this.box.role = "img";
    this.box.innerHTML = DIAL;
    this.needle = this.box.querySelector<SVGGElement>(".compass-needle")!;
    this.box.append(this.distance);
    after.after(this.box);
  }

  get visible(): boolean {
    return !this.box.hidden;
  }

  /** Points from `own` with the view direction `yaw` (up on the dial) to `place`. No place hides the compass. */
  show(place: CompassPlace | undefined, own?: { readonly x: number; readonly z: number }, yaw = 0): void {
    this.box.hidden = !place || !own;
    if (!place || !own) return;
    const { x, y } = mapPlace(own, yaw, place, 1);
    this.needle.style.rotate = `${Math.atan2(x, -y)}rad`;
    this.box.ariaLabel = place.label;
    if (this.distance.textContent !== place.text) this.distance.textContent = place.text;
  }
}
