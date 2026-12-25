import { Vector3 } from "three";
import type { PerspectiveCamera } from "three";
import type { Vec3 } from "@kit/sim";
import data from "@game/data/view/people.json" with { type: "json" };
import { byId } from "./dom.ts";
import { bubbleOutline, bubblePlace, bubbleSeconds } from "./speechBubbleRules.ts";

/** The words of a person in the level. */
export interface Speech {
  readonly name: string;
  readonly text: string;
  /** The top of the head of the speaker. */
  readonly at: Vec3;
}

/**
 * The comic speech bubble of a person in the level (quotes need line breaks, and the notice plaque
 * has none). It looks like the bubbles of European comics of the 1940s to 1960s. It hangs over the head of the speaker. When the speaker is out of the picture, it waits at the edge and
 * its tail points there. The elements are in index.html, the values are in game/data/view/people.json (`bubble`).
 */
export class SpeechBubble {
  private readonly box = byId("speech");
  private readonly name = byId("speech-name");
  private readonly text = byId("speech-text");
  private readonly line = byId<SVGPathElement & HTMLElement>("speech-line");
  private outline = "";
  private readonly point = new Vector3();
  private speech: Speech | undefined;
  private left = 0;

  /** Nobody speaks now. */
  get free(): boolean {
    return this.speech === undefined;
  }

  say(speech: Speech): void {
    this.speech = speech;
    this.left = bubbleSeconds(speech.text);
    this.name.textContent = speech.name;
    this.text.textContent = speech.text;
    this.box.hidden = false;
    // Balanced lines are shorter than the box. The paper then closes around the lines.
    this.box.style.width = "";
    const words = document.createRange();
    words.selectNodeContents(this.text);
    const { paddingLeft, paddingRight } = getComputedStyle(this.box);
    this.box.style.width = `${Math.ceil(words.getBoundingClientRect().width + parseFloat(paddingLeft) + parseFloat(paddingRight)) + 1}px`;
  }

  /** Follows the speaker. `shown` is false when no game shows: the words end. */
  update(camera: PerspectiveCamera, shown: boolean, seconds: number): void {
    if (!this.speech) return;
    this.left -= seconds;
    if (this.left <= 0 || !shown) {
      this.speech = undefined;
      this.box.hidden = true;
      return;
    }
    this.box.dataset.leaving = String(this.left < data.bubble.fadeSeconds);
    camera.updateMatrixWorld();
    const eye = this.point.set(...this.speech.at).applyMatrix4(camera.matrixWorldInverse);
    const behind = eye.z > -0.1;
    const side = eye.x;
    const { x, y } = behind ? eye : eye.applyMatrix4(camera.projectionMatrix);
    const { innerWidth: width, innerHeight: height } = window;
    const size = { width: this.box.offsetWidth, height: this.box.offsetHeight };
    const place = bubblePlace(
      behind ? { x: side < 0 ? -2 : 2, y: 0 } : { x, y },
      { width, height },
      size,
      document.body.dataset.touch === undefined ? undefined : data.bubble.touchTopPixels,
    );
    this.box.dataset.tail = place.tail;
    // The pen draws a new line only when the bubble or its tail changes by a pixel.
    const outline = bubbleOutline(size, place.tail, Math.round(place.tailAt));
    if (outline !== this.outline) this.line.setAttribute("d", (this.outline = outline));
    this.box.style.transform = `translate(${place.left}px, ${place.top}px)`;
  }
}
