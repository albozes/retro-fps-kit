// The front screens of a game without own ones: a list of the missions, then one page for the chosen mission.
import type { MenuAction } from "../input/devices.ts";
import { adventures } from "../missions.ts";
import type { Choice } from "../missions.ts";
import { ROOMS_AVAILABLE } from "../net/signal.ts";
import type { FrontHandlers, FrontView } from "../screens.ts";
import type { CastPicker } from "./castPicker.ts";
import { byId } from "./dom.ts";
import type { PadHint } from "./padHints.ts";
import { navigateSheet, sheetHints } from "./sheetNav.ts";

const KEYS: Partial<Record<string, MenuAction>> = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", Escape: "back" };

export class PlainFront implements FrontView {
  blocked = false;
  private readonly root = byId("front");
  private readonly title = byId("title-screen");
  private readonly page = byId("mission-screen");
  private readonly start = byId<HTMLButtonElement>("start");
  private readonly handlers: FrontHandlers;
  private readonly picker: CastPicker;
  private readonly missions: HTMLButtonElement[];
  private chosen = 0;
  /** The mission that the game joined last. */
  private joined = 0;
  private ready = false;
  /** The player pressed Start with a controller before the match was ready. A mouse lock needs a new click. */
  private startWanted = false;
  private padUsed = false;

  constructor(handlers: FrontHandlers, picker: CastPicker) {
    this.handlers = handlers;
    this.picker = picker;
    // `data-names="label"` on the list: the buttons show the short `label` of adventures.json, not the title of the mission.
    const short = byId("missions").dataset.names === "label";
    this.missions = adventures.map(({ mission, label }, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "plate";
      button.textContent = short ? label : mission.title;
      button.addEventListener("click", () => this.openMission(index));
      return button;
    });
    byId("missions").append(...this.missions);
    byId("cast-page").hidden = !picker.offered;
    byId("title-multiplayer").hidden = !ROOMS_AVAILABLE;
    byId("title-multiplayer").addEventListener("click", () => handlers.onMultiplayer());
    byId("title-settings").addEventListener("click", () => handlers.onSettings());
    byId("mission-back").addEventListener("click", () => this.show("title"));
    this.start.addEventListener("click", () => this.startMission());
    window.addEventListener("pointerdown", () => (this.padUsed = false));
    window.addEventListener("keydown", (event) => {
      if (!this.open || this.blocked) return;
      this.padUsed = false;
      const action = KEYS[event.key];
      if (!action) return;
      event.preventDefault();
      this.act(action);
    });
  }

  get open(): boolean {
    return !this.root.hidden;
  }

  set open(open: boolean) {
    this.root.hidden = !open;
    this.picker.setActive(open && !this.page.hidden);
    if (open) this.focusFirst();
  }

  get choice(): Choice {
    const { level, mode } = adventures[this.chosen]!.mission;
    return { ...this.picker.loadout, level, mode };
  }

  get hints(): readonly PadHint[] {
    return [...sheetHints(this.shown), ...(this.page.hidden ? [] : [{ keys: ["back"], label: "Back" } as const])];
  }

  show(screen: "title" | "mission"): void {
    this.title.hidden = screen !== "title";
    this.page.hidden = screen !== "mission";
    this.startWanted = false;
    this.picker.setActive(this.open && screen === "mission");
    this.focusFirst();
  }

  focusFirst(): void {
    (this.page.hidden ? this.missions[this.chosen] : this.start)?.focus();
  }

  nav(action: MenuAction): void {
    if (this.blocked) return;
    this.padUsed = true;
    this.act(action);
  }

  setStatus(message: string, ready: boolean): void {
    byId("front-status").textContent = byId("mission-status").textContent = message;
    this.start.setAttribute("aria-disabled", String(!ready));
    this.ready = ready;
    if (ready && this.startWanted && this.open && !this.blocked) this.startMission();
  }

  showTimes(): void {
    const text = this.handlers.timesOf(adventures[this.chosen]!.mission);
    byId("mission-times").textContent = text ?? "";
    byId("mission-times").hidden = text === undefined;
  }

  chosenAgain(): void {
    this.startWanted = false;
  }

  private get shown(): HTMLElement {
    return this.page.hidden ? this.title : this.page;
  }

  private act(action: MenuAction): void {
    if (action !== "back") {
      navigateSheet(this.shown, action);
      if (action !== "confirm") this.handlers.onMove();
    } else if (!this.page.hidden) this.show("title");
  }

  private openMission(index: number): void {
    const adventure = adventures[index]!;
    this.chosen = index;
    byId("mission-title").textContent = adventure.mission.title;
    byId("mission-brief").textContent = adventure.mission.brief;
    this.showTimes();
    this.picker.setWeaponRule();
    this.picker.showIn(byId("cast-page"));
    this.show("mission");
    if (index !== this.joined) this.handlers.onChoice(this.choice);
    this.joined = index;
    this.handlers.onOpen(adventure);
    this.handlers.onPageTurn();
  }

  private startMission(): void {
    this.startWanted = !this.ready && this.padUsed;
    if (this.ready) this.handlers.onStart(adventures[this.chosen]!, this.padUsed ? "pad" : "pointer");
  }
}
