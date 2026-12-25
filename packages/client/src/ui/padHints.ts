// The bar at the bottom of each menu that names the controller buttons: what each one does at this moment.
import { padButtonName } from "../input/padNames.ts";
import type { PadKind } from "../input/padNames.ts";
import type { MenuAction } from "../input/devices.ts";
import { byId } from "./dom.ts";

/** `keys`: menu actions, or the directions of the stick and the D-pad. */
export interface PadHint {
  readonly keys: readonly (Exclude<MenuAction, "up" | "down" | "left" | "right"> | "vertical" | "horizontal" | "all")[];
  readonly label: string;
}

const bar = byId("pad-hints");
let shown = "";
let namedKind: PadKind | undefined;

/** The drawings of the names that are shapes, in a box of 24. */
const shapes: Readonly<Record<string, string>> = {
  "✕": '<path d="M4 4l16 16M20 4L4 20"/>',
  "○": '<circle cx="12" cy="12" r="9"/>',
  "□": '<path d="M4 4h16v16H4z"/>',
  "△": '<path d="M12 3l10 17H2z"/>',
};

/** Writes the name of a button into its keycap: letters as text, a shape as a drawing. */
export function showButtonName(cap: HTMLElement, name: string): void {
  if (cap.dataset.name === name) return;
  cap.dataset.name = name;
  const shape = shapes[name];
  if (shape) cap.innerHTML = `<svg class="pad-shape" viewBox="0 0 24 24" aria-hidden="true">${shape}</svg>`;
  else cap.textContent = name;
}

/** A D-pad with the arms that work here in the full color. */
function directions(kind: "vertical" | "horizontal" | "all"): Element {
  const holder = document.createElement("span");
  const arm = (path: string, on: boolean) => `<path d="${path}" ${on ? "" : 'opacity="0.3"'}/>`;
  const [vertical, horizontal] = [kind !== "horizontal", kind !== "vertical"];
  holder.className = "pad-directions";
  holder.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${arm("M12 1l5 5v4H7V6zM12 23l5-5v-4H7v4z", vertical)}${arm("M1 12l5-5h3v10H6zM23 12l-5-5h-3v10h3z", horizontal)}</svg>`;
  return holder;
}

/** Shows what the buttons do now. The bar is visible only while the player uses a controller (`body[data-pad]`). */
export function renderPadHints(hints: readonly PadHint[], kind: PadKind): void {
  if (kind !== namedKind) {
    namedKind = kind;
    // The keycaps that stand in the page itself.
    for (const cap of document.querySelectorAll<HTMLElement>("[data-pad-key]")) showButtonName(cap, padButtonName(kind, cap.dataset.padKey as MenuAction));
  }
  // An open dialog lies over the whole page, so the bar moves into it.
  const place = document.querySelector("dialog[open]") ?? document.body;
  if (bar.parentElement !== place) place.append(bar);
  const next = JSON.stringify([kind, hints]);
  if (next === shown) return;
  shown = next;
  bar.hidden = hints.length === 0;
  bar.replaceChildren(
    ...hints.map(({ keys, label }) => {
      const hint = document.createElement("span");
      hint.className = "hint";
      for (const key of keys) {
        if (key === "vertical" || key === "horizontal" || key === "all") hint.append(directions(key));
        else {
          const cap = Object.assign(document.createElement("span"), { className: "key" });
          showButtonName(cap, padButtonName(kind, key));
          hint.append(cap);
        }
      }
      hint.append(Object.assign(document.createElement("span"), { className: "hint-label", textContent: label }));
      return hint;
    }),
  );
}
