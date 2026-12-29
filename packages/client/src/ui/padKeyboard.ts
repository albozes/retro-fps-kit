// The keyboard on the screen for a controller: it types a player name or a room code into a text field.
import { CODE_LENGTH, CODE_LETTERS } from "../../../signal/src/door.ts";
import type { MenuAction } from "../input/devices.ts";
import { byId } from "./dom.ts";
import type { PadHint } from "./padHints.ts";
import { nextIndex } from "./sheetNav.ts";

export interface TypingJob {
  readonly field: HTMLInputElement;
  readonly title: string;
  /** "code" has only the letters of a room code, and closes after the last one. */
  readonly kind: "name" | "code";
  /** The control that gets the focus after the last letter of a code. */
  readonly next?: HTMLElement;
}

const COLUMNS = 10;
const NAME_KEYS = "1234567890qwertyuiopasdfghjkl'zxcvbnm-._äöüßéèàçñø";

const root = byId("pad-keyboard");
const title = byId("pad-keyboard-title");
const value = byId("pad-keyboard-value");
const grid = byId("pad-keyboard-keys");

let job: TypingJob | undefined;
let rows: HTMLButtonElement[][] = [];
let capital = false;

const limit = () => (job!.kind === "code" ? CODE_LENGTH : job!.field.maxLength);

function key(label: string, press: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "pad-letter";
  button.textContent = label;
  button.addEventListener("click", press);
  return button;
}

function show(): void {
  const text = job!.field.value;
  value.textContent = text;
  // A name starts with a capital letter, also after a space.
  if (job!.kind === "name") setCapital(text === "" || text.endsWith(" "));
}

function setCapital(on: boolean): void {
  capital = on;
  for (const button of grid.querySelectorAll<HTMLButtonElement>("[data-letter]")) {
    const letter = button.dataset.letter!;
    // "ß" has no single capital letter.
    button.textContent = on && letter.toUpperCase().length === 1 ? letter.toUpperCase() : letter;
  }
}

function write(text: string): void {
  job!.field.value = text;
  job!.field.dispatchEvent(new Event("input", { bubbles: true }));
  show();
}

function type(letter: string): void {
  const text = [...job!.field.value];
  if (text.length >= limit()) return;
  write([...text, letter].join(""));
  if (job!.kind === "code" && text.length + 1 >= CODE_LENGTH) close(job!.next);
}

const erase = () => write([...job!.field.value].slice(0, -1).join(""));

function close(focus: HTMLElement | undefined = job?.field): void {
  if (!job) return;
  job = undefined;
  root.hidden = true;
  // In a headset, a text field with the focus opens the keyboard of the system over the game.
  if (document.body.dataset.headset === undefined || !(focus instanceof HTMLInputElement)) focus?.focus();
}

function open(next: TypingJob): void {
  job = next;
  title.textContent = next.title;
  const letters = [...(next.kind === "code" ? CODE_LETTERS : NAME_KEYS)];
  const buttons = letters.map((letter) => {
    const button = key(letter, () => type(button.textContent));
    if (next.kind === "name") button.dataset.letter = letter;
    return button;
  });
  rows = [];
  for (let index = 0; index < buttons.length; index += COLUMNS) rows.push(buttons.slice(index, index + COLUMNS));
  const wide = [
    ...(next.kind === "name" ? [key("Shift", () => setCapital(!capital)), key("Space", () => type(" "))] : []),
    key("Delete", erase),
    key("Done", () => close(next.kind === "code" ? next.next : next.field)),
  ];
  const last = document.createElement("div");
  last.className = "pad-letters-wide";
  last.append(...wide);
  rows.push(wide);
  grid.replaceChildren(...buttons, last);
  root.hidden = false;
  show();
  (next.kind === "name" ? rows[1]! : rows[0]!)[0]!.focus();
}

/** Moves in the rows. The last row has fewer and wider keys, so the column goes over by its share of the width. */
function move(action: "up" | "down" | "left" | "right"): void {
  const y = rows.findIndex((row) => row.includes(document.activeElement as HTMLButtonElement));
  if (y < 0) return rows[0]![0]!.focus();
  const row = rows[y]!;
  const x = row.indexOf(document.activeElement as HTMLButtonElement);
  if (action === "left" || action === "right") return row[nextIndex(x, row.length, action === "left" ? -1 : 1)]!.focus();
  const target = rows[nextIndex(y, rows.length, action === "up" ? -1 : 1)]!;
  target[Math.min(target.length - 1, Math.floor(((x + 0.5) / row.length) * target.length))]!.focus();
}

// The real keyboard and the mouse take over at once.
window.addEventListener(
  "keydown",
  () => {
    if (job) close(job.field);
  },
  { capture: true },
);
window.addEventListener("pointerdown", (event) => {
  if (job && !(event.target instanceof Node && root.contains(event.target))) close(job.field);
});

export const padKeyboard = {
  open,
  close,

  get isOpen(): boolean {
    return job !== undefined;
  },

  /** The controller buttons of the open keyboard. */
  hints: [
    { keys: ["all"], label: "Choose" },
    { keys: ["confirm"], label: "Type" },
    { keys: ["erase"], label: "Delete" },
    { keys: ["back"], label: "Close" },
  ] satisfies PadHint[],

  nav(action: MenuAction): void {
    if (action === "up" || action === "down" || action === "left" || action === "right") move(action);
    else if (action === "confirm") {
      if (document.activeElement instanceof HTMLButtonElement && root.contains(document.activeElement)) document.activeElement.click();
    } else if (action === "erase") erase();
    else if (action === "back") close();
  },
};
