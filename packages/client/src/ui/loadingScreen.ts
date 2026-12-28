import { pictures } from "@game/data/files.ts";
import loading from "@game/data/view/loading.json" with { type: "json" };
import type { Briefing } from "./briefing.ts";
import { byId } from "./dom.ts";
import { LoadingGate } from "./loadingGate.ts";

/**
 * The photos of the maps: `game/assets/ui/loading/<adventure>-<n>.webp`. `gamePhoto()` in the
 * console of the game takes one without HUD and weapon.
 */

/** The photo URLs of one adventure, in file order. */
export function adventurePhotos(adventure: string): string[] {
  return Object.keys(pictures)
    .filter((path) => path.startsWith(`loading/${adventure}-`))
    .sort()
    .map((path) => pictures[path]!);
}

/** The photos that loaded or load now, by address. The elements stay, so the browser keeps the pictures. */
const photoLoads = new Map<string, { image: HTMLImageElement; loaded: Promise<void> }>();

/**
 * Loads the photos of one adventure at high priority. The game calls this when a comic opens, before the level files
 * load: when the photos loaded only at Start, the level files took the line, and the loading screen stayed without a
 * photo for 9 seconds. Resolves when all photos have loaded.
 * Rejects when a photo does not load.
 */
export function preloadPhotos(adventure: string): Promise<void> {
  const loads = adventurePhotos(adventure).map((url) => {
    let entry = photoLoads.get(url);
    if (!entry) {
      const image = new Image();
      image.fetchPriority = "high";
      const loaded = new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => {
          photoLoads.delete(url);
          reject(new Error(`The loading photo ${url} did not load.`));
        };
      });
      image.src = url;
      entry = { image, loaded };
      photoLoads.set(url, entry);
    }
    return entry.loaded;
  });
  return Promise.all(loads).then(() => undefined);
}

/**
 * The loading screen: black-and-white photos of the map fade one into the next over the dark desk, with a loading bar.
 * A card in front of them tells the player what to do (ui/briefing.ts). A new card also shows when the level is ready.
 * It covers the game screen while the level loads and compiles (GameView.prepare).
 * The menu music fades out when it shows (`onShow`). The loading music (music scene "loading") starts only when the
 * load is long: after the fade (`musicOutSeconds`) and a silence (`silenceSeconds`).
 */
export class LoadingScreen {
  private readonly gate = new LoadingGate(loading.minSeconds, loading.musicOutSeconds + loading.silenceSeconds);
  private readonly root = byId("loading");
  private readonly photoFrame = byId("loading-photos");
  private readonly bar = byId("loading-bar");
  private readonly fill = byId("loading-fill");
  private readonly events: { onShow(): void; onLong(): void; onHide(long: boolean): void };
  private photos: HTMLImageElement[] = [];
  private photoIndex = 0;
  private photoSeconds = 0;
  private progress = 0;
  /** The level is ready. Only the card keeps the screen. */
  private ready = false;
  private briefing: Briefing | undefined;
  /** The cards that the player had time to read since the page load. */
  private readonly read = new Set<string>();

  constructor(events: { onShow(): void; onLong(): void; onHide(long: boolean): void }) {
    this.events = events;
    // The screen fades out over the level, then it goes.
    this.root.addEventListener("animationend", (event) => {
      if (event.target === this.root && event.animationName === "screen-out") this.root.hidden = true;
    });
    // The release, not the press: a press would go on as a shot in the game.
    for (const type of ["pointerup", "keyup"]) window.addEventListener(type, () => this.skip());
  }

  /** The adventure of the next level. Its photos load now, so they are ready when the screen shows. */
  set adventure(id: string | undefined) {
    this.photos = (id ? adventurePhotos(id) : []).map((url) => {
      const photo = document.createElement("img");
      photo.className = "loading-photo";
      photo.src = url;
      photo.alt = "";
      photo.decoding = "async";
      // A photo that has faded out stops its push-in. It is invisible then, so its return to the first size does not show.
      photo.addEventListener("transitionend", () => {
        if (!photo.classList.contains("shown")) photo.classList.remove("fading");
      });
      return photo;
    });
    this.photoFrame.replaceChildren(...this.photos);
    // Each start begins with another photo.
    this.photoIndex = Math.floor(Math.random() * Math.max(1, this.photos.length));
  }

  /** The card of the next match. Undefined: no card. */
  show(briefing: Briefing | undefined): void {
    this.briefing = briefing;
    const card = byId("briefing");
    card.hidden = briefing === undefined;
    if (!briefing) return;
    const picture = byId<HTMLImageElement>("briefing-picture");
    picture.hidden = briefing.picture === undefined;
    if (briefing.picture) picture.src = briefing.picture;
    byId("briefing-title").textContent = briefing.title;
    byId("briefing-goal").textContent = briefing.goal;
    byId("briefing-note").textContent = briefing.note;
  }

  /** The player has read the card. A press that started the match does not count, so the first moments do nothing. */
  skip(): void {
    if (this.gate.visible && this.ready && this.gate.seconds >= loading.minSeconds && this.briefing) this.read.add(this.briefing.id);
  }

  /** True while the screen covers the game, also while it fades out. */
  get visible(): boolean {
    return this.gate.visible;
  }

  /**
   * `inGame`: the game screen shows. `ready`: the level shows.
   * `progress`: the share of the level load that is done, 0 to 1 (GameView.loadProgress).
   */
  update(inGame: boolean, ready: boolean, seconds: number, progress: number): void {
    this.ready = ready;
    const { briefing } = this;
    if (briefing && this.gate.visible && this.gate.seconds >= loading.briefingSeconds) this.read.add(briefing.id);
    const wanted = inGame && (!ready || (briefing !== undefined && !this.read.has(briefing.id)));
    const change = this.gate.step(wanted, seconds);
    if (change === "show") {
      this.root.classList.remove("leaving");
      this.root.hidden = false;
      this.progress = 0;
      this.photoSeconds = 0;
      this.showPhoto(true);
      this.events.onShow();
    } else if (change === "long") {
      // A ready level goes straight to its own music.
      if (!ready) this.events.onLong();
    } else if (change === "hide") {
      this.root.classList.add("leaving");
      this.events.onHide(this.gate.long);
    }
    if (!this.gate.visible) return;
    // The bar never goes back. A new load can add to the count of loads, but the bar waits for it.
    this.progress = Math.max(this.progress, ready ? 1 : progress);
    this.fill.style.transform = `scaleX(${this.progress})`;
    this.bar.setAttribute("aria-valuenow", String(Math.round(this.progress * 100)));
    this.photoSeconds += seconds;
    // A headset shows no photos.
    if (document.body.dataset.headset === undefined && this.photos.length > 1 && this.photoSeconds >= loading.photoSeconds) {
      this.photoSeconds = 0;
      this.photoIndex = (this.photoIndex + 1) % this.photos.length;
      this.showPhoto();
    }
  }

  /**
   * The photo at `photoIndex` fades in over the one before it. The old photo keeps its push-in while it fades out
   * (class `fading`), so it does not snap back to its first size. `fresh`: the screen shows again, no photo fades out.
   */
  private showPhoto(fresh = false): void {
    this.photos.forEach((photo, index) => {
      const { classList } = photo;
      if (index === this.photoIndex) {
        if (classList.contains("fading") || fresh) {
          // The push-in starts again from the first size. A style read between the changes restarts the animation.
          classList.remove("fading", "shown");
          void photo.offsetWidth;
        }
        classList.add("shown");
      } else if (fresh) {
        classList.remove("shown", "fading");
      } else if (classList.contains("shown")) {
        classList.replace("shown", "fading");
      }
    });
  }
}
