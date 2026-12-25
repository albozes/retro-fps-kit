import { difficultyIds } from "@kit/sim";
import flashData from "@game/data/view/muzzleFlashes.json" with { type: "json" };
import inputData from "../data/input.json" with { type: "json" };
import type { AimAssistLevel } from "../input/aimAssist.ts";
import type { MenuAction } from "../input/devices.ts";
import { saveSettings } from "../settings.ts";
import type { Settings } from "../settings.ts";
import type { QualityTier } from "../view/gameView.ts";
import { byId } from "./dom.ts";
import type { PadHint } from "./padHints.ts";
import { navigateSheet, sheetHints, stepTab } from "./sheetNav.ts";

/** "pause" during an adventure. "settings" when the title screen opens the sheet. */
export type MenuMode = "pause" | "settings";

export interface MenuHandlers {
  onPlay(): void;
  onPicture(): void;
  onLeave(): void;
  /** The host of a room with friends: one press asks this question first, the second press leaves. */
  leaveQuestion(): string | undefined;
  onBack(): void;
  onMusicVolume(): void;
  onSoundVolume(): void;
  /** The sheet closed, and the player changed a setting on it. */
  onSaved(): void;
  /** The player chose another difficulty. */
  onDifficulty(): void;
}

/** The art tokens of the journal (ui/tokens.css). The menu loads them early, so the book never opens without its art. */
const JOURNAL_ART = [
  "--art-journal-cover",
  "--art-journal-page",
  "--art-bookmark-red",
  "--art-bookmark-blue",
  "--art-bookmark-ochre",
  "--art-bookmark-green",
] as const;

/**
 * Loads and decodes the journal art. A border image loads only when its element shows first, so the first open
 * of the sheet showed the book without its cover for a moment. Sets `data-art` on the sheet when all art is ready.
 */
function preloadJournalArt(root: HTMLElement): void {
  const style = getComputedStyle(document.documentElement);
  // The built game has relative addresses: an address in the style sheet counts from the file of the style sheet.
  // `npm run dev` puts the styles into the page, with addresses from the root.
  const base = [...document.styleSheets].find((sheet) => sheet.href)?.href ?? document.baseURI;
  const loads = JOURNAL_ART.map(async (token) => {
    const url = /url\(["']?([^"')]+)["']?\)/.exec(style.getPropertyValue(token))?.[1];
    // A game without art has a flat shape here (tokens.css).
    if (!url) return;
    const image = new Image();
    image.src = new URL(url, base).href;
    await image.decode();
  });
  Promise.all(loads).then(
    () => root.setAttribute("data-art", ""),
    (error: unknown) => console.error("The art of the settings journal did not load.", error),
  );
}

/** Arrow keys on a chosen bookmark: each arrow goes to the next or the previous bookmark (ARIA tabs). */
const TAB_KEYS: Readonly<Record<string, 1 | -1>> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

/** The pause and settings sheet: an open travel journal. Each bookmark (tab) opens one page of settings. */
export class Menu {
  private readonly root = byId("menu");
  private readonly title = byId("menu-title");
  private readonly status = byId("status");
  private readonly play = byId<HTMLButtonElement>("play");
  private readonly leave = byId<HTMLButtonElement>("leave");
  private readonly back = byId<HTMLButtonElement>("settings-back");
  private readonly bookmarks = [...this.root.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  private current: MenuMode = "pause";
  private changedSettings = false;
  private readonly handlers: MenuHandlers;

  constructor(settings: Settings, handlers: MenuHandlers) {
    this.handlers = handlers;
    const save = () => {
      saveSettings(settings);
      this.changedSettings = true;
    };
    this.play.addEventListener("click", () => handlers.onPlay());
    const leaveText = this.leave.textContent;
    let asked = false;
    const ask = (question?: string) => {
      asked = question !== undefined;
      this.leave.textContent = question ?? leaveText;
    };
    this.leave.addEventListener("click", () => {
      const question = asked ? undefined : handlers.leaveQuestion();
      ask(question);
      if (question === undefined) handlers.onLeave();
    });
    // Everything else takes the question back.
    this.leave.addEventListener("blur", () => ask());
    document.addEventListener("pointerdown", (event) => event.target !== this.leave && ask());
    this.back.addEventListener("click", () => handlers.onBack());
    for (const bookmark of this.bookmarks) {
      bookmark.addEventListener("click", () => this.openPage(bookmark));
      bookmark.addEventListener("keydown", (event) => {
        const direction = TAB_KEYS[event.key];
        if (!direction) return;
        event.preventDefault();
        stepTab(bookmark, direction);
      });
    }
    // The journal opens on the first page. Later it opens on the page that the player read last.
    this.openPage(this.bookmarks[0]!);
    preloadJournalArt(this.root);
    window.addEventListener("keydown", (event) => {
      if (this.open && this.current === "settings" && event.key === "Escape") {
        event.preventDefault();
        handlers.onBack();
      }
    });
    for (const name of ["mouse", "controller"] as const) {
      const slider = byId<HTMLInputElement>(`${name}-speed`);
      const output = byId(`${name}-speed-value`);
      const { min, max, step } = inputData.sensitivity;
      Object.assign(slider, { min: String(min), max: String(max), step: String(step) });
      slider.value = String(settings[name]);
      output.textContent = settings[name].toFixed(1);
      slider.addEventListener("input", () => {
        settings[name] = Number(slider.value);
        output.textContent = settings[name].toFixed(1);
        save();
      });
    }
    for (const [name, key, changed] of [
      ["music", "music", () => handlers.onMusicVolume()],
      ["sound", "sound", () => handlers.onSoundVolume()],
    ] as const) {
      const slider = byId<HTMLInputElement>(`${name}-volume`);
      const output = byId(`${name}-volume-value`);
      slider.value = String(settings[key]);
      output.textContent = `${Math.round(settings[key] * 100)} %`;
      slider.addEventListener("input", () => {
        settings[key] = Number(slider.value);
        output.textContent = `${Math.round(settings[key] * 100)} %`;
        save();
        changed();
      });
    }
    const rumble = byId<HTMLInputElement>("rumble");
    rumble.checked = settings.rumble;
    rumble.addEventListener("change", () => {
      settings.rumble = rumble.checked;
      save();
    });
    const assist = byId<HTMLSelectElement>("aim-assist");
    for (const [level, { label }] of Object.entries(inputData.aimAssist.levels)) assist.add(new Option(label, level));
    assist.value = settings.aimAssist;
    assist.addEventListener("change", () => {
      settings.aimAssist = assist.value as AimAssistLevel;
      save();
    });
    const difficulty = byId<HTMLSelectElement>("difficulty");
    // The ids come from the sim data, from easy to hard. The label is the id with a capital letter.
    for (const id of difficultyIds()) difficulty.add(new Option(id[0]!.toUpperCase() + id.slice(1), id));
    difficulty.value = settings.difficulty;
    difficulty.addEventListener("change", () => {
      settings.difficulty = difficulty.value;
      save();
      handlers.onDifficulty();
    });
    const select = byId<HTMLSelectElement>("quality");
    select.value = settings.quality;
    select.addEventListener("change", () => {
      settings.quality = select.value as QualityTier;
      save();
      handlers.onPicture();
    });
    const flashes = byId<HTMLSelectElement>("flashes");
    // The choices come from the data. The label is the style name with a capital letter.
    for (const choice of flashData.choices) flashes.add(new Option(choice[0]!.toUpperCase() + choice.slice(1), choice));
    flashes.value = settings.flashes;
    flashes.addEventListener("change", () => {
      settings.flashes = flashes.value;
      save();
      handlers.onPicture();
    });
    const retro = byId<HTMLInputElement>("retro");
    retro.checked = settings.retro;
    retro.addEventListener("change", () => {
      settings.retro = retro.checked;
      save();
      handlers.onPicture();
    });
  }

  get open(): boolean {
    return !this.root.hidden;
  }

  set open(open: boolean) {
    this.root.hidden = !open;
    if (!open && this.changedSettings) {
      this.changedSettings = false;
      this.handlers.onSaved();
    }
    const first = this.current === "pause" ? this.play : this.back;
    if (open) first.focus();
    else first.blur();
  }

  /**
   * A controller action on the open sheet. Gives "resume" when the controller resumes the game: B on the pause
   * sheet, or A on Resume. The caller resumes without the mouse lock. B on the settings sheet presses Back.
   */
  nav(action: MenuAction): "resume" | undefined {
    const pause = this.current === "pause";
    const first = pause ? this.play : this.back;
    const onFirst = !this.root.contains(document.activeElement) || document.activeElement === first;
    if (action === "back" || (action === "confirm" && onFirst)) {
      if (first.disabled) return undefined;
      if (pause) return "resume";
      first.click();
      return undefined;
    }
    // Before the first choice, a press only shows the focus on Resume or Back.
    if (!this.root.contains(document.activeElement) && action !== "previousPage" && action !== "nextPage") {
      if (!first.disabled) first.focus();
      return undefined;
    }
    navigateSheet(this.root, action);
    return undefined;
  }

  /** The controller buttons of the open sheet. */
  get hints(): PadHint[] {
    return [...sheetHints(this.root), { keys: ["back"], label: this.current === "pause" ? "Resume" : "Back" }];
  }

  get mode(): MenuMode {
    return this.current;
  }

  /** Opens the sheet with Resume and Leave adventure. */
  showPause(): void {
    this.setMode("pause");
    this.open = true;
  }

  /** Opens the sheet with only the settings and Back. */
  showSettings(): void {
    this.setMode("settings");
    this.open = true;
  }

  /** Shows a message. The player can resume only when `ready` is true. */
  setStatus(message: string, ready: boolean): void {
    this.status.textContent = message;
    this.play.disabled = !ready;
  }

  /** Shows the page of `bookmark`. The other pages stay in their place (no jump of the book), but are hidden and inert. */
  private openPage(bookmark: HTMLButtonElement): void {
    for (const each of this.bookmarks) {
      const chosen = each === bookmark;
      each.setAttribute("aria-selected", String(chosen));
      each.tabIndex = chosen ? 0 : -1;
      byId(each.getAttribute("aria-controls")!).inert = !chosen;
    }
  }

  private setMode(mode: MenuMode): void {
    this.current = mode;
    this.title.textContent = mode === "pause" ? "Paused" : "Settings";
    this.play.hidden = mode !== "pause";
    this.leave.hidden = mode !== "pause";
    this.back.hidden = mode !== "settings";
  }
}
