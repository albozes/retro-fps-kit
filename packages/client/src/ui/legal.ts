// The "i" button of the menus and its panel: imprint, privacy policy, licenses and the AI notice.
import game from "@game/data/game.json" with { type: "json" };
import { aiNotice as ai, imprint, privacy } from "@game/data/files.ts";
import type { MenuAction } from "../input/devices.ts";
import { LICENSES } from "../legal/licenses.ts";
import { boldParts, parseBlocks } from "../legal/markdown.ts";
import { byId } from "./dom.ts";
import type { PadHint } from "./padHints.ts";
import { nextIndex } from "./sheetNav.ts";

function textNodes(source: string): Node[] {
  return parseBlocks(source).map((block) => {
    // The panel title is the h2, so the headings of a file start one level lower.
    const element = document.createElement(block.level ? `h${block.level + 2}` : "p");
    block.lines.forEach((line, index) => {
      if (index > 0) element.append(document.createElement("br"));
      boldParts(line).forEach((part, place) => {
        if (place % 2 === 0) element.append(part);
        else element.append(Object.assign(document.createElement("strong"), { textContent: part }));
      });
    });
    return element;
  });
}

function licenseNodes(): Node[] {
  return LICENSES.flatMap((license) => [
    Object.assign(document.createElement("h3"), { textContent: license.name }),
    Object.assign(document.createElement("p"), { textContent: license.use }),
    Object.assign(document.createElement("pre"), { textContent: license.text }),
  ]);
}

const PAGES: Readonly<Record<string, () => Node[]>> = {
  imprint: () => textNodes(imprint),
  privacy: () => textNodes(privacy),
  licenses: licenseNodes,
  ai: () => textNodes(ai),
};
/** One press of up or down on a controller scrolls this part of the text height. */
const SCROLL_STEP = 0.4;

const button = byId<HTMLButtonElement>("legal-button");
const dialog = byId<HTMLDialogElement>("legal");
const body = byId("legal-body");
const close = byId<HTMLButtonElement>("legal-close");
const tabs = [...dialog.querySelectorAll<HTMLButtonElement>("[data-page]")];
let focusBefore: Element | null = null;
// The version of the build, so a player can name it in a report (vite.config.ts sets the value).
byId("legal-version").textContent = `${game.title} ${import.meta.env.VITE_APP_VERSION ?? "dev"}`;

function showPage(tab: HTMLButtonElement): void {
  for (const other of tabs) other.setAttribute("aria-pressed", String(other === tab));
  body.replaceChildren(...PAGES[tab.dataset.page!]!());
  body.scrollTop = 0;
}

function open(page = "imprint"): void {
  focusBefore = document.activeElement;
  const tab = tabs.find((other) => other.dataset.page === page)!;
  showPage(tab);
  dialog.showModal();
  tab.focus();
}

/** A menu button exists on the screen: the front screens, the pause sheet, the settings or the results. */
const onMenu = () => button.getClientRects().length > 0;

button.addEventListener("click", () => open());
const aiLabel = byId<HTMLButtonElement>("ai-label");
aiLabel.addEventListener("click", () => open("ai"));
// A mouse click must not take the focus from the menu item, so the keys go on from there.
for (const each of [button, aiLabel]) each.addEventListener("mousedown", (event) => event.preventDefault());
close.addEventListener("click", () => dialog.close());
for (const tab of tabs) tab.addEventListener("click", () => showPage(tab));
dialog.addEventListener("close", () => {
  if (focusBefore instanceof HTMLElement) focusBefore.focus();
});

// The panel owns the keys while it is open. The menus behind it must not react.
window.addEventListener(
  "keydown",
  (event) => {
    if (dialog.open) event.stopPropagation();
    else if (event.code === "KeyI" && !event.repeat && !event.ctrlKey && !event.metaKey && onMenu()) open();
  },
  { capture: true },
);

export const legal = {
  get open(): boolean {
    return dialog.open;
  },

  /** The controller buttons of the open panel. */
  hints: [
    { keys: ["horizontal"], label: "Change page" },
    { keys: ["vertical"], label: "Scroll" },
    { keys: ["back"], label: "Close" },
  ] satisfies PadHint[],

  /** Takes the controller actions of the frame. It gives back the actions that the menus behind can use. */
  nav(actions: readonly MenuAction[]): readonly MenuAction[] {
    if (!dialog.open) {
      if (!actions.includes("info") || !onMenu()) return actions;
      open();
      return [];
    }
    for (const action of actions) {
      if (action === "back" || action === "info") dialog.close();
      else if (action === "up" || action === "down") body.scrollBy({ top: (action === "up" ? -1 : 1) * body.clientHeight * SCROLL_STEP });
      else if (action === "left" || action === "right" || action === "previousPage" || action === "nextPage") {
        const index = tabs.findIndex((tab) => tab.getAttribute("aria-pressed") === "true");
        const next = tabs[nextIndex(index, tabs.length, action === "left" || action === "previousPage" ? -1 : 1)]!;
        showPage(next);
        next.focus();
      } else if (action === "confirm" && document.activeElement === close) dialog.close();
    }
    return [];
  },
};
