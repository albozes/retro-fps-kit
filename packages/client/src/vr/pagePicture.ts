// The picture of an open screen of the page for the headset: a headset shows no page. A hidden frame holds a copy of the
// screen at one fixed size, so the window of the browser does not matter. Its picture is the real page: the same styles,
// fonts and art. The spots tell where the buttons and the settings are.
//
// Marks in the HTML: `data-vr="skip"` leaves an element out. `data-vr="flat"` shows it, but no hand can press it.
// `data-vr="solid"` on a screen keeps its ground.
// The style `--vr-depth` makes an element a solid thing of its own (menuLayers.ts).
// On a canvas: `data-vr="floor"` lies under the feet of the player, `data-vr="live"` moves. Both get the event "picture"
// before each copy, with the size in `detail` (PictureSize), and draw at once then.
import data from "../data/vr.json" with { type: "json" };

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface Spot extends Box {
  readonly element: HTMLElement;
}

/** A thing that stands before the player. */
export interface Layer {
  readonly element: HTMLElement;
  /** The layer around it. */
  readonly inside: HTMLElement | undefined;
  /** The element that a hand presses here. */
  readonly press: HTMLElement | undefined;
  /** Without its turn on the page (`angle`, in radians, clockwise). */
  readonly box: Box;
  readonly angle: number;
  /** Meters to the player, from the arc or from the layer around it. */
  readonly depth: number;
  readonly thick: number;
  readonly edge: string;
  /** A free form, not a box. */
  readonly shape: boolean;
  /** Turn around the up axis, in radians. */
  readonly turn: number;
}

export interface Taken {
  readonly image: HTMLImageElement;
  /** Each one after the layer around it. */
  readonly layers: readonly Layer[];
  readonly spots: readonly Spot[];
  readonly live: { readonly canvas: HTMLCanvasElement; readonly box: Box; readonly inside: HTMLElement | undefined } | undefined;
  /** A bar that fills (`data-vr="bar"`). Its value is `aria-valuenow`. */
  readonly bar: { readonly element: HTMLElement; readonly box: Box; readonly inside: HTMLElement | undefined } | undefined;
}

/** Asks a canvas to draw now, at the size of a box in pixels of the page. */
export function askPicture(canvas: HTMLCanvasElement, width: number, height: number): void {
  canvas.dispatchEvent(new CustomEvent<PictureSize>("picture", { detail: { width, height, scale: SCALE } }));
}
export interface PictureSize {
  readonly width: number;
  readonly height: number;
  /** Pixels of the canvas for one pixel of the page. */
  readonly scale: number;
}

const [WIDTH, HEIGHT] = data.menu.page as [number, number];
const SCALE = data.menu.pixels[0]! / WIDTH;
const PRESSABLE = "button, select, input[type=range], input[type=checkbox], input[type=text]";
/** The class of the thing that a hand points at. The styles for `:hover` count for it. */
const POINT = "vr-point";
const EMPTY = "data:,";
/** The animations of a picture stand at their start, and many of them start invisible. */
const STILL = `*, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; }
[data-vr="skip"], ${data.menu.skip.flatMap((id) => [`#${id}`, `label[for="${id}"]`, `output[for="${id}"]`]).join(", ")} { display: none !important; }`;

const files = new Map<string, Promise<string>>();

const dataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error("The browser did not read a picture of the page."));
    reader.readAsDataURL(blob);
  });

/** A file of the page as text: a picture of a page can load nothing. */
function inlined(url: string): Promise<string> {
  if (url.startsWith("data:")) return Promise.resolve(url);
  let file = files.get(url);
  if (!file) {
    file = fetch(url).then(async (answer) => {
      if (!answer.ok) throw new Error(`The page has no file ${url}.`);
      return dataUrl(await answer.blob());
    });
    file.catch(() => files.delete(url));
    files.set(url, file);
  }
  return file;
}

/** A picture at the size that it has on the panel. A large file makes each new picture of the page slow. */
async function shrunk(source: HTMLImageElement | HTMLCanvasElement, width: number, height: number): Promise<string> {
  const [w, h] = source instanceof HTMLImageElement ? [source.naturalWidth, source.naturalHeight] : [source.width, source.height];
  if (!w || !h || !width || !height) return EMPTY;
  const share = Math.min(1, Math.max((width * SCALE) / w, (height * SCALE) / h));
  const small = document.createElement("canvas");
  [small.width, small.height] = [Math.max(1, Math.round(w * share)), Math.max(1, Math.round(h * share))];
  const pen = small.getContext("2d")!;
  pen.imageSmoothingQuality = "high";
  pen.drawImage(source, 0, 0, small.width, small.height);
  return new Promise((resolve, reject) => small.toBlob((blob) => (blob ? resolve(dataUrl(blob)) : reject(new Error("The browser did not copy a picture of the page."))), "image/webp", 0.9));
}

const shrunkImages = new Map<string, Promise<string>>();
function image(source: HTMLImageElement, width: number, height: number): Promise<string> {
  // It has not loaded: a width alone is there after the first bytes. The next picture of the page has it.
  if (!source.complete || !source.naturalWidth) return Promise.resolve(EMPTY);
  const key = `${source.currentSrc} ${Math.round(width / 16)} ${Math.round(height / 16)}`;
  let one = shrunkImages.get(key);
  if (!one) {
    one = shrunk(source, width, height);
    one.catch(() => shrunkImages.delete(key));
    shrunkImages.set(key, one);
  }
  return one;
}

const URL_PART = /url\((?:"([^"]*)"|'([^']*)'|([^)"']*))\)/g;

interface Font {
  readonly text: string;
  readonly family: string;
  readonly weight: string;
  readonly range: string;
}

const FONT_FACE = /@font-face\s*{[^}]*}/g;

/**
 * The styles of the page with full addresses. It reads the source text: the browser drops a `background` with a variable
 * when it writes a rule as text.
 */
async function sourceOf(): Promise<string> {
  const read = async (text: string, base: string): Promise<string> => {
    const full = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(URL_PART, (_, a?: string, b?: string, c?: string) => {
      const url = a ?? b ?? c ?? "";
      return `url("${url.startsWith("data:") || url.startsWith("#") ? url : new URL(url, base).href}")`;
    });
    const parts = full.split(/@import\s+(?:url\()?["']([^"']+)["']\)?[^;]*;/);
    // Each second part is the address of an import.
    return (await Promise.all(parts.map((part, index) => (index % 2 ? file(new URL(part, base).href) : part)))).join("\n");
  };
  const file = async (url: string): Promise<string> => {
    // The development server sends a script without this wish.
    const answer = await fetch(url, { headers: { accept: "text/css" } });
    if (!answer.ok) throw new Error(`The page has no file ${url}.`);
    return read(await answer.text(), url);
  };
  const sheets = [...document.querySelectorAll<HTMLStyleElement | HTMLLinkElement>('style, link[rel="stylesheet"]')];
  const texts = await Promise.all(sheets.map((sheet) => (sheet instanceof HTMLLinkElement ? file(sheet.href) : read(sheet.textContent, document.baseURI))));
  // The root of the picture is not the root of the page.
  // A hand points, but a picture has no pointer: the browser would drop the styles for one there.
  return texts.join("\n").replace(/\((?:any-)?hover:\s*hover\)/g, "(min-width: 0)").replace(/\((?:any-)?hover:\s*none\)/g, "(max-width: 0)").replaceAll(":hover", `.${POINT}`).replaceAll(":root", "html");
}

const bare = (family: string): string => family.replace(/["']/g, "").trim();

const tidyRange = (range: string): string => range.replace(/\s/g, "").toUpperCase();

/** The value of a bar and the width of its bright part. They change with each picture. */
const BAR_VALUE = /aria-valuenow="[^"]*"|transform: scaleX\([^)]*\);?/g;

export class PagePicture {
  private readonly frame = document.createElement("iframe");
  private readonly style: Promise<{ readonly text: string; readonly fonts: readonly Font[] }>;

  constructor() {
    const { frame } = this;
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    frame.style.cssText = `position: fixed; left: 0; top: 0; width: ${WIDTH}px; height: ${HEIGHT}px; border: 0; visibility: hidden; pointer-events: none; z-index: -1;`;
    document.body.append(frame);
    const page = frame.contentDocument!;
    this.style = sourceOf().then((source) => {
      const own = page.createElement("style");
      own.textContent = `${source}\n${STILL}`;
      page.head.append(own);
      const fonts = [...own.sheet!.cssRules].flatMap((rule) => {
        const { style } = rule as CSSFontFaceRule;
        return rule.type === CSSRule.FONT_FACE_RULE ? [{ text: rule.cssText, family: bare(style.getPropertyValue("font-family")), weight: style.getPropertyValue("font-weight"), range: style.getPropertyValue("unicode-range") }] : [];
      });
      return { text: source.replace(FONT_FACE, ""), fonts };
    });
    // `take` tells the player. Without this line, the browser reports the same error once more.
    this.style.catch(() => undefined);
  }

  /**
   * The browser rounds the line height `normal` in another way inside a picture. Over many rows, the things in the picture
   * then lie some pixels beside their measured places. So each line gets its height in pixels.
   */
  private fixLines(page: Document, copies: readonly HTMLElement[]): void {
    const view = page.defaultView!;
    const samples = new Map<string, HTMLElement>();
    const lines: [HTMLElement, HTMLElement][] = [];
    for (const one of copies) {
      if (!one.checkVisibility()) continue;
      const { lineHeight, fontFamily, fontSize, fontWeight, fontStyle } = view.getComputedStyle(one);
      if (lineHeight !== "normal") continue;
      const key = [fontFamily, fontSize, fontWeight, fontStyle].join("|");
      let sample = samples.get(key);
      if (!sample) {
        sample = page.createElement("div");
        sample.textContent = "X";
        Object.assign(sample.style, { position: "absolute", visibility: "hidden", lineHeight: "normal", fontFamily, fontSize, fontWeight, fontStyle });
        samples.set(key, sample);
      }
      lines.push([one, sample]);
    }
    page.body.append(...samples.values());
    const heights = new Map([...samples.values()].map((sample) => [sample, sample.getBoundingClientRect().height]));
    for (const sample of samples.values()) sample.remove();
    for (const [one, sample] of lines) one.style.lineHeight = `${heights.get(sample)!}px`;
  }

  /** A change of this text needs a new picture. */
  static keyOf(root: HTMLElement): string {
    const values = [...root.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select")].map((field) => (field instanceof HTMLInputElement && field.type === "checkbox" ? field.checked : field.value));
    // A picture that loaded late.
    const loaded = [...root.querySelectorAll("img")].filter(({ complete, naturalWidth }) => complete && naturalWidth > 0).length;
    return JSON.stringify([loaded, document.documentElement.outerHTML.slice(0, 200), root.outerHTML.replace(BAR_VALUE, ""), values]);
  }

  /** `clear`: the ground of the screen is not in the picture. */
  async take(root: HTMLElement, pointed: HTMLElement | undefined, clear: boolean): Promise<Taken> {
    const style = await this.style;
    const page = this.frame.contentDocument!;
    for (const [from, to] of [[document.documentElement, page.documentElement], [document.body, page.body]] as const) {
      for (const { name } of [...to.attributes]) to.removeAttribute(name);
      for (const { name, value } of from.attributes) if (name !== "data-touch" && name !== "data-pad") to.setAttribute(name, value);
    }
    page.body.style.cssText += `margin: 0; width: ${WIDTH}px; height: ${HEIGHT}px; overflow: hidden; background: none;`;
    page.documentElement.style.background = "none";

    const copy = page.importNode(root, true);
    const [originals, copies] = [[root, ...root.querySelectorAll<HTMLElement>("*")], [copy, ...copy.querySelectorAll<HTMLElement>("*")]];
    const twin = new Map<Element, HTMLElement>(copies.map((one, index) => [one, originals[index]!]));
    for (const [one, original] of twin as Map<HTMLElement, HTMLElement>) {
      if (original instanceof HTMLInputElement) {
        if (original.type === "checkbox") one.toggleAttribute("checked", original.checked);
        else one.setAttribute("value", original.value);
      } else if (original instanceof HTMLSelectElement) [...(one as HTMLSelectElement).options].forEach((option, index) => option.toggleAttribute("selected", index === original.selectedIndex));
      else if (original instanceof HTMLImageElement && original.naturalWidth && !one.hasAttribute("width")) {
        // The copy has its size before its file loads.
        one.setAttribute("width", String(original.naturalWidth));
        one.setAttribute("height", String(original.naturalHeight));
      } else if (original instanceof HTMLCanvasElement) {
        one.setAttribute("width", String(original.width));
        one.setAttribute("height", String(original.height));
      }
    }
    // The keys of a keyboard have no use here.
    for (const table of copy.querySelectorAll("table")) {
      const body = table.querySelector("tbody");
      if (!table.closest(`#${data.menu.controlsPage}`) || !body) continue;
      table.querySelector("thead")?.remove();
      body.replaceChildren(
        ...data.menu.controls.map(([name, value]) => {
          const row = page.createElement("tr");
          const [head, cell] = [page.createElement("th"), page.createElement("td")];
          head.scope = "row";
          [head.textContent, cell.textContent] = [name!, value!];
          row.append(head, cell);
          return row;
        }),
      );
    }
    page.body.replaceChildren(copy);
    await page.fonts.ready;

    this.fixLines(page, copies);

    // The places without the lift of the chosen thing, else it moves away from the hand.
    const spots: Spot[] = [];
    for (const one of copy.querySelectorAll<HTMLElement>(PRESSABLE)) {
      if (one.closest('[inert], [data-vr="flat"], [aria-disabled="true"], :disabled') || !one.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      const box = one.getBoundingClientRect();
      const top = page.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      // A thing that lies under another one cannot be pressed, as on the page.
      if (!top || !(one.contains(top) || top.contains(one))) continue;
      spots.push({ x: box.x, y: box.y, width: box.width, height: box.height, element: twin.get(one)! });
    }
    const chosen = copies.find((one) => pointed && twin.get(one) === pointed);
    for (let one: Element | null = chosen ?? null; one; one = one.parentElement) one.classList.add(POINT);

    if (clear && root.dataset.vr !== "solid") copy.style.background = "none";
    let live: Taken["live"];
    let bar: Taken["bar"];
    const layers: Layer[] = [];
    const layerAround = (one: Element): Layer | undefined => {
      for (let up = one.parentElement; up; up = up.parentElement) {
        const found = layers.find(({ element }) => element === twin.get(up));
        if (found) return found;
      }
      return undefined;
    };
    const waits: Promise<unknown>[] = [];
    const used = new Set<string>();
    const families = new Set<string>();
    const view = this.frame.contentWindow!;
    for (const one of copies) {
      const original = twin.get(one)!;
      // A closed list shows the text of its option, but the option itself counts as invisible.
      if (one.localName === "option" || one.localName === "optgroup") continue;
      // An element without an own box counts as invisible too, but its children show.
      if (view.getComputedStyle(one).display === "contents") continue;
      if (!one.checkVisibility()) {
        // It takes no room, and its art need not load.
        if (one !== copy) one.replaceChildren();
        if (original instanceof HTMLImageElement) one.removeAttribute("src");
        continue;
      }
      const own = view.getComputedStyle(one);
      const depth = own.getPropertyValue("--vr-depth").trim();
      if (depth && one.offsetWidth > 0) {
        const round = one.getBoundingClientRect();
        let angle = 0;
        for (let up: Element | null = one; up; up = up.parentElement) angle += Number.parseFloat(view.getComputedStyle(up).rotate) || 0;
        const [width, height] = [one.offsetWidth, one.offsetHeight];
        const value = (name: string) => Number.parseFloat(own.getPropertyValue(name)) || 0;
        const press = one.closest(PRESSABLE);
        layers.push({
          element: original,
          inside: layerAround(one)?.element,
          press: spots.find(({ element }) => press && element === twin.get(press))?.element,
          box: { x: round.x + (round.width - width) / 2, y: round.y + (round.height - height) / 2, width, height },
          angle: (angle * Math.PI) / 180,
          depth: Number.parseFloat(depth),
          thick: value("--vr-thick"),
          edge: own.getPropertyValue("--vr-edge").trim() || "#3a3f44",
          shape: own.getPropertyValue("--vr-shape").trim() === "free",
          turn: (value("--vr-turn") * Math.PI) / 180,
        });
      }
      if (original.dataset.vr === "bar") {
        const { x, y, width, height } = one.getBoundingClientRect();
        // When the bar is a thing of its own, it lies on itself.
        bar = { element: original, box: { x, y, width, height }, inside: depth ? original : layerAround(one)?.element };
        one.style.color = "transparent";
        for (const part of one.children) (part as HTMLElement).style.visibility = "hidden";
      }
      for (const part of [undefined, "::before", "::after"]) {
        const look = view.getComputedStyle(one, part);
        if (part && look.content === "none") continue;
        for (const [, url] of `${look.backgroundImage} ${look.borderImageSource} ${look.maskImage} ${look.listStyleImage} ${look.content}`.matchAll(/url\("([^"]*)"\)/g)) used.add(url!);
        for (const family of look.fontFamily.split(",")) families.add(`${bare(family)} ${look.fontWeight}`);
      }
      if (original instanceof HTMLImageElement) {
        waits.push(image(original, one.offsetWidth, one.offsetHeight).then((url) => one.setAttribute("src", url)));
        one.removeAttribute("srcset");
        one.removeAttribute("loading");
      } else if (original instanceof HTMLCanvasElement) {
        const kind = original.dataset.vr;
        if (kind === "floor") one.style.display = "none";
        else if (kind === "live") {
          const box = one.getBoundingClientRect();
          live = { canvas: original, box: { x: box.x + one.clientLeft, y: box.y + one.clientTop, width: one.clientWidth, height: one.clientHeight }, inside: layerAround(one)?.element };
        } else {
          // Without scripts, as in a picture, a canvas has no size of its own.
          const [width, height] = [one.offsetWidth, one.offsetHeight];
          const { display } = view.getComputedStyle(one);
          Object.assign(one.style, { display: display === "inline" ? "inline-block" : display, boxSizing: "border-box", width: `${width}px`, height: `${height}px` });
          waits.push(shrunk(original, width, height).then((url) => (one.style.background = `url("${url}") center / 100% 100% no-repeat`)));
        }
      }
    }
    const loaded = [...page.fonts].filter(({ status }) => status === "loaded").map((face) => `${bare(face.family)} ${face.weight} ${tidyRange(face.unicodeRange)}`);
    const wanted = style.fonts.filter(({ family, weight, range }) => families.has(`${family} ${weight}`) && (range === "" || loaded.includes(`${family} ${weight} ${tidyRange(range)}`)));
    const fonts = wanted.map(async ({ text }) => {
      // The first source is the modern format.
      const url = [...text.matchAll(URL_PART)][0]?.[1] ?? "";
      const file = await inlined(url);
      return text.replace(/src:[^;]*;/, () => `src: url("${file}");`);
    });
    const art = new Map<string, string>();
    waits.push(...[...used].map(async (url) => art.set(url, await inlined(url))));
    const [faces] = await Promise.all([Promise.all(fonts), ...waits]);
    const css = style.text.replace(URL_PART, (whole, url: string) => (url.startsWith("#") || url.startsWith("data:") ? whole : `url("${art.get(url) ?? EMPTY}")`));

    const rem = view.getComputedStyle(page.documentElement).fontSize;
    const sheet = page.createElement("style");
    sheet.textContent = [css, ...faces, STILL].join("\n");
    const html = page.documentElement.cloneNode(false) as HTMLElement;
    html.append(sheet, page.body.cloneNode(true));
    const text = new XMLSerializer().serializeToString(html);
    // `width` and `height` are also the size for `vw` and `vh`. The font size of the root is the size for `rem`.
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" style="font-size: ${rem}"><foreignObject width="100%" height="100%">${text}</foreignObject></svg>`;
    const picture = new Image();
    // Not an address of a blob: the browser locks a canvas that shows one with HTML inside.
    picture.src = await dataUrl(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }));
    await picture.decode();
    return { image: picture, layers, spots, live, bar };
  }

  dispose(): void {
    this.frame.remove();
  }
}
