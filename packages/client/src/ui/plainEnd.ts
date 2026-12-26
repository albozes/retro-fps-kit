// The end screen of a game without an own one: the picture of the last moment and the facts of the run.
import type { MenuAction } from "../input/devices.ts";
import { clockText, recordText } from "../missions.ts";
import type { EndHandlers, EndResult, EndView } from "../screens.ts";
import { byId } from "./dom.ts";
import type { PadHint } from "./padHints.ts";
import { navigateSheet, sheetHints } from "./sheetNav.ts";

export class PlainEnd implements EndView {
  private readonly root = byId("results");
  private readonly again = byId("results-again");
  private readonly menu = byId("results-menu");

  constructor(handlers: EndHandlers) {
    this.again.addEventListener("click", handlers.onAgain);
    this.menu.addEventListener("click", handlers.onMenu);
  }

  get open(): boolean {
    return !this.root.hidden;
  }

  get hints(): readonly PadHint[] {
    return [...sheetHints(this.root), { keys: ["back"], label: (this.menu.hidden ? this.again : this.menu).textContent }];
  }

  show({ photo, run, enemies, next, ...result }: EndResult): void {
    const facts: readonly (readonly [string, string | undefined])[] = [
      ["Time", clockText(result.timeSeconds)],
      ["Best time", run?.best === undefined ? undefined : clockText(run.best)],
      ["Target time", run?.target === undefined ? undefined : clockText(run.target)],
      ["Retries", String(result.retries)],
      ["Difficulty", result.difficulty[0]!.toUpperCase() + result.difficulty.slice(1)],
      ["Taken down", enemies && String(enemies.takenDown)],
      ["Got away", enemies && String(enemies.gotAway)],
    ];
    byId("results-facts").replaceChildren(
      ...facts.flatMap(([name, value]) => (value === undefined ? [] : [Object.assign(document.createElement("dt"), { textContent: name }), Object.assign(document.createElement("dd"), { textContent: value })])),
    );
    const record = run && recordText(run);
    byId("results-record").textContent = record ?? "";
    byId("results-record").hidden = record === undefined;
    byId("results-page").replaceChildren(photo);
    this.again.textContent = next ?? "Play again";
    this.menu.hidden = next !== undefined;
    this.root.hidden = false;
    this.again.focus();
  }

  hide(): void {
    this.root.hidden = true;
    byId("results-page").replaceChildren();
  }

  nav(action: MenuAction): void {
    if (action === "back") (this.menu.hidden ? this.again : this.menu).click();
    else navigateSheet(this.root, action);
  }
}
