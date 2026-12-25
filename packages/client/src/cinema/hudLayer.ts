import { canSee, eyePosition } from "@kit/sim";
import type { GameEvent, Level, PlayerState, RemotePlayer } from "@kit/sim";
import type { PerspectiveCamera } from "three";
import "../style.css";
import indexPage from "../../index.html?raw";
import adventures from "@game/data/view/adventures.json" with { type: "json" };
import { GuardFinder } from "../ui/guardFinder.ts";
import { Hud } from "../ui/hud.ts";
import type { Special } from "../ui/hud.ts";
import { hurtBearing } from "../ui/hurtFeedback.ts";
import { SpeechBubble } from "../ui/speechBubble.ts";
import type { Speech } from "../ui/speechBubble.ts";

/** A canvas that can draw page elements (the HTML-in-canvas API of Chromium, behind a flag). Only the render tool uses it. */
type ElementCanvas = HTMLCanvasElement & { requestPaint(): void; onpaint: (() => void) | null };
type ElementPen = CanvasRenderingContext2D & { drawElementImage(element: Element, x: number, y: number): void };

/** The part of a 9:16 picture above and below its 4:5 crop, in percent of the height. */
const CROP_EDGE = 14.9;
/** The real HUD of the game over an `eyes` shot. */
export class HudLayer {
  private readonly hud: Hud;
  private readonly finder: GuardFinder;
  private readonly speech: SpeechBubble;
  private readonly level: Level;
  private readonly canvas = document.createElement("canvas") as ElementCanvas;
  private readonly pen = this.canvas.getContext("2d") as ElementPen;
  private readonly element: HTMLElement;
  private readonly tall = window.innerHeight > window.innerWidth;

  constructor(level: Level) {
    this.level = level;
    // The elements come from the page of the game, so there is no second copy of them.
    const element = new DOMParser().parseFromString(indexPage, "text/html").getElementById("hud");
    if (!element) throw new Error("index.html has no HUD.");
    if (!("drawElementImage" in this.pen)) throw new Error("This browser cannot draw the HUD into a video. The tool needs Chromium with CanvasDrawElement.");
    const { innerWidth: width, innerHeight: height } = window;
    Object.assign(this.canvas, { width, height });
    this.canvas.setAttribute("layoutsubtree", "");
    this.canvas.setAttribute("content", "drawable");
    this.canvas.style.cssText = `position: fixed; inset: 0; width: ${width}px; height: ${height}px;`;
    element.setAttribute("drawable", "");
    element.style.cssText = `position: relative; inset: auto; width: ${width}px; height: ${height}px;`;
    this.element = document.adoptNode(element);
    this.canvas.append(this.element);
    document.body.append(this.canvas);
    const still = document.createElement("style");
    // The frames of a film do not follow the clock of the browser, so nothing in the HUD moves on its own.
    // A bubble shows for one or two seconds only, so its words are larger than in the game.
    still.textContent = "#hud, #hud * { transition: none !important; animation: none !important; } #mini-map { visibility: hidden; } #hud .speech { max-width: 34rem; } #hud .speech p { font-size: 2.3rem; }";
    // A tall picture: the parts in the corners stay inside the 4:5 crop in the middle of the picture.
    if (this.tall) still.textContent += ` #hud .guard-finder, #hud .hud-top { margin-top: ${CROP_EDGE}vh; } #hud .ammo, #hud .special-call { margin-bottom: ${CROP_EDGE}vh; }`;
    document.head.append(still);
    this.hud = new Hud();
    // The film hides the mini-map. A failed map area is a console error, which the film render reports.
    this.finder = new GuardFinder(this.hud, (message) => console.error(message));
    this.speech = new SpeechBubble();
    const theme = adventures.adventures.find(({ mission }) => mission.level === level.id)?.hudTheme;
    if (theme) this.hud.theme = theme;
  }

  /** Nobody speaks now. */
  get quiet(): boolean {
    return this.speech.free;
  }

  say(speech: Speech): void {
    this.speech.say(speech);
  }

  flash(): void {
    this.hud.flash();
  }

  event(event: GameEvent, own: PlayerState, others: readonly PlayerState[]): void {
    if (event.type === "shot" && event.player !== own.id) this.finder.alert(event.player);
    if (event.type !== "hit") return;
    if (event.attacker === own.id) this.hud.hit(event.zone, event.killed);
    const shooter = others.find(({ id }) => id === event.attacker);
    if (event.victim === own.id) this.hud.hurt(shooter ? hurtBearing(own, own.yaw, shooter) : undefined);
  }

  /** The HUD as a picture, after the browser has painted the last update. */
  async picture(): Promise<HTMLCanvasElement> {
    const { canvas, pen, element } = this;
    const map = element.querySelector<HTMLCanvasElement>("#mini-map")!;
    await new Promise<void>((done, fail) => {
      const late = setTimeout(() => fail(new Error("The browser did not paint the HUD in 5 s.")), 5000);
      canvas.onpaint = () => {
        clearTimeout(late);
        canvas.onpaint = null;
        pen.clearRect(0, 0, canvas.width, canvas.height);
        pen.drawElementImage(element, 0, 0);
        // Chromium draws a canvas inside a canvas at a wrong place, so the mini-map comes alone.
        if (map.width > 0 && map.offsetParent) {
          const { x, y, width, height } = map.getBoundingClientRect();
          pen.drawImage(map, x, y, width, height);
        }
        done();
      };
      canvas.requestPaint();
    });
    return canvas;
  }

  update(own: PlayerState, others: readonly RemotePlayer[], camera: PerspectiveCamera, seconds: number, special: Special | undefined): void {
    const eye = eyePosition(own);
    const inSight = new Set(others.filter((other) => canSee(this.level, eye, [other.x, other.y + 1.2, other.z])).map(({ id }) => id));
    this.finder.update({ level: this.level, own, objects: undefined, yaw: own.yaw, others, cleanup: undefined, camera, inSight, friends: [] }, seconds);
    this.hud.update(own, { roster: [] }, seconds, this.level.id);
    this.hud.special(special, "mouse");
    this.speech.update(camera, true, seconds);
  }
}
