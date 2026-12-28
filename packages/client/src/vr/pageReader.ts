// Reads the open screen of the page for the headset: its texts, buttons, settings and pictures. A headset shows no page.
// It reads normal HTML, so the own screens of a game work too. `data-vr="skip"` on an element leaves it out.
// `data-vr="show"` on a hidden picture shows it only here: the drawn name of the game, for example.
import data from "../data/vr.json" with { type: "json" };

export type Item =
  | { readonly kind: "title" | "heading" | "text"; readonly text: string; readonly element: HTMLElement }
  | { readonly kind: "fact"; readonly name: string; readonly value: string }
  | { readonly kind: "button" | "tab"; readonly text: string; readonly element: HTMLButtonElement; readonly off: boolean; readonly chosen: boolean }
  /** A button that is a picture with a name below it, for example the cover of a mission. */
  | { readonly kind: "card"; readonly text: string; readonly element: HTMLButtonElement; readonly off: boolean; readonly picture: HTMLImageElement }
  /** A choice with a button on each side (`role="spinbutton"`). */
  | { readonly kind: "stepper"; readonly text: string; readonly element: HTMLElement; readonly value: string; readonly less: HTMLButtonElement; readonly more: HTMLButtonElement }
  | { readonly kind: "range"; readonly text: string; readonly element: HTMLInputElement; readonly value: string; readonly share: number }
  | { readonly kind: "choice"; readonly text: string; readonly element: HTMLSelectElement; readonly value: string }
  | { readonly kind: "switch"; readonly text: string; readonly element: HTMLInputElement; readonly on: boolean }
  | { readonly kind: "picture"; readonly element: HTMLImageElement }
  | { readonly kind: "bar"; readonly share: number };

export type Picture = HTMLImageElement | HTMLCanvasElement;

export interface PageScreen {
  /** The sheets of the screen, side by side. */
  readonly columns: readonly (readonly Item[])[];
  /** A picture that belongs to the screen, for example the last moment of a mission. */
  readonly picture: Picture | undefined;
  /** A picture that fills the screen behind all. */
  readonly backdrop: Picture | undefined;
}

const skipped = new Set(data.menu.skip);
/** Smaller pictures are icons. */
const PICTURE_PIXELS = 200;

const tidy = (text: string): string => text.replace(/\s+/g, " ").trim();
/** The text that a person sees: without hidden parts and without the keys of a keyboard (`data-vr="skip"`). */
const seen = (node: Node): string => {
  if (!(node instanceof Element)) return node.nodeType === Node.TEXT_NODE ? (node.textContent ?? "") : "";
  if (node.getAttribute("aria-hidden") === "true" || (node as HTMLElement).dataset.vr === "skip" || !node.checkVisibility()) return "";
  const text = [...node.childNodes].map(seen).join("");
  // Boxes stand apart on the page, also without a space in the text.
  return getComputedStyle(node).display === "inline" ? text : ` ${text} `;
};
const textOf = (element: Element): string => tidy(element.getAttribute("aria-label") ?? seen(element));
/** The label of a paragraph only names it for a screen reader. Its text is the content. */
const contentOf = (element: Element): string => tidy(seen(element)) || textOf(element);

export function readScreen(root: HTMLElement): PageScreen {
  let picture: Picture | undefined;
  let backdrop: Picture | undefined;
  let items: Item[] = [];
  const labelOf = (element: HTMLElement): string => {
    const label = (element as HTMLInputElement).labels?.[0];
    if (!label) return textOf(element);
    const parts = [...label.children].filter((part) => part instanceof HTMLElement && part.checkVisibility() && part !== element);
    return (parts.length > 0 ? parts.map(textOf).join(" ") : [...label.childNodes].filter((node) => node !== element).map((node) => node.textContent).join(" ")).replace(/\s+/g, " ").trim();
  };
  const visit = (element: Element): void => {
    if (element instanceof HTMLImageElement && element.dataset.vr === "show") {
      if (element.parentElement?.checkVisibility() && element.naturalWidth > 0) items.push({ kind: "picture", element });
      return;
    }
    if (!(element instanceof HTMLElement) || element.inert || element.getAttribute("aria-hidden") === "true" || element.dataset.vr === "skip" || skipped.has(element.id) || !element.checkVisibility({ visibilityProperty: true })) return;
    if (element instanceof HTMLImageElement || element instanceof HTMLCanvasElement) {
      const [width, height] = element instanceof HTMLImageElement ? [element.naturalWidth, element.naturalHeight] : [element.width, element.height];
      if (Math.min(width, height) < PICTURE_PIXELS) return;
      const fills = element.clientWidth >= innerWidth * 0.95 && element.clientHeight >= innerHeight * 0.95;
      if (fills) backdrop ??= element;
      else picture ??= element;
    } else if (element.getAttribute("role") === "spinbutton") {
      const [less, more] = [element.querySelector<HTMLButtonElement>("[data-step='-1']"), element.querySelector<HTMLButtonElement>("[data-step='1']")];
      if (less && more) items.push({ kind: "stepper", text: textOf(element), element, value: element.getAttribute("aria-valuetext") ?? "", less, more });
    } else if (element instanceof HTMLButtonElement) {
      const text = textOf(element);
      const tab = element.getAttribute("role") === "tab";
      const off = element.disabled || element.getAttribute("aria-disabled") === "true";
      const picture = [...element.querySelectorAll("img")].find((image) => image.checkVisibility() && Math.min(image.naturalWidth, image.naturalHeight) >= PICTURE_PIXELS);
      if (text && picture) items.push({ kind: "card", text, element, off, picture });
      else if (text) items.push({ kind: tab ? "tab" : "button", text, element, off, chosen: element.getAttribute("aria-selected") === "true" });
    } else if (element instanceof HTMLSelectElement) {
      items.push({ kind: "choice", text: labelOf(element), element, value: element.selectedOptions[0]?.text ?? "" });
    } else if (element instanceof HTMLInputElement) {
      const text = labelOf(element);
      if (element.type === "checkbox") items.push({ kind: "switch", text, element, on: element.checked });
      else if (element.type === "range") {
        const [min, max, value] = [Number(element.min || 0), Number(element.max || 100), Number(element.value)];
        const shown = root.querySelector(`output[for="${element.id}"]`)?.textContent ?? element.value;
        items.push({ kind: "range", text, element, value: shown, share: (value - min) / (max - min) });
      }
    } else if (element.tagName === "TABLE") {
      // The table of the page has the keys of a keyboard. A person in a headset holds two controllers.
      for (const [name, value] of data.menu.controls) items.push({ kind: "fact", name: name!, value: value! });
    } else if (element.getAttribute("role") === "progressbar") {
      items.push({ kind: "bar", share: Number(element.getAttribute("aria-valuenow")) / 100 });
    } else if (element.tagName === "DL") {
      const names = [...element.querySelectorAll("dt")].filter((name) => name.checkVisibility());
      for (const name of names) items.push({ kind: "fact", name: textOf(name), value: name.nextElementSibling ? textOf(name.nextElementSibling) : "" });
    } else if (/^H[1-6]$/.test(element.tagName)) {
      const text = textOf(element);
      if (text) items.push({ kind: element.tagName === "H1" ? "title" : "heading", text, element });
    } else if ((element.tagName === "P" || element.tagName === "LI") && !element.querySelector("button, input, select")) {
      const text = contentOf(element);
      if (text) items.push({ kind: "text", text, element });
    } else if (element.tagName !== "LABEL" && element.tagName !== "OUTPUT") for (const child of element.children) visit(child);
  };
  const sheets = [...root.querySelectorAll<HTMLElement>(".journal-page")].filter((sheet) => sheet.checkVisibility());
  const columns = (sheets.length > 0 ? sheets : [root]).map((sheet) => {
    items = [];
    visit(sheet);
    return items;
  });
  return { columns: columns.filter((column) => column.length > 0), picture, backdrop };
}
