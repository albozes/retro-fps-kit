// The data of `variety` in look.json, and its check. `npm run check` reads it too, so it has no drawing code.
import look from "@game/data/view/look.json" with { type: "json" };

/** One value, or the lowest and the highest one. Each guard gets its own value between them. */
export type Range = number | readonly [number, number];

export interface Marks {
  readonly kind: "none" | "spots" | "stripes" | "patches";
  readonly colors?: readonly string[];
  /** The distance from one mark to the next. */
  readonly sizeMeters?: Range;
  /** How much of the skin the marks cover, from 0 to 1. */
  readonly cover?: Range;
  /** How strong the color of the marks is, from 0 to 1. */
  readonly share?: Range;
  /** How much the marks shine in the dark, from 0 to 1. */
  readonly glow?: Range;
}

export interface Variety {
  /** The main color of the painted skin. Then `colors` replace it exactly, and parts in another hue (a pale belly) keep theirs. */
  readonly skin?: string;
  /** The guards take these body colors in turn. Without `skin`, they multiply the texture and can only make it darker. */
  readonly colors?: readonly string[];
  /** Texels brighter than this keep their color, for example a pale belly: from the first value on, fully from the second. */
  readonly keepPale?: readonly [number, number];
  /** The largest random change of the color, in both directions. */
  readonly shift?: { readonly hueDegrees?: number; readonly saturation?: number; readonly lightness?: number };
  /** A second color that starts at `fromMeters` above the feet and is full at `toMeters`. */
  readonly fade?: { readonly colors: readonly string[]; readonly fromMeters: number; readonly toMeters: number; readonly share?: Range };
  /** The guards take these entries in turn. */
  readonly marks?: readonly Marks[];
  /** A painted color that shines in the dark, for example a lure or glowing spots of the texture. */
  readonly paintGlow?: { readonly color: string; readonly glow: number };
  /** The largest random change of a size, in both directions, as a share: 0.05 is 5 %. */
  readonly size?: { readonly height?: number; readonly head?: number; readonly belly?: number };
}

export const KINDS = ["none", "spots", "stripes", "patches"] as const;
/** The hit zones do not grow with the body, so the sizes stay small. */
const MOST = { height: 0.05, head: 0.15, belly: 0.25 } as const;
const FIELDS = {
  variety: ["skin", "colors", "keepPale", "shift", "fade", "marks", "paintGlow", "size"],
  paintGlow: ["color", "glow"],
  shift: ["hueDegrees", "saturation", "lightness"],
  fade: ["colors", "fromMeters", "toMeters", "share"],
  marks: ["kind", "colors", "sizeMeters", "cover", "share", "glow"],
  size: Object.keys(MOST),
} as const;

/** The entries of look.json. */
export const varieties = ((look as unknown as { readonly variety?: { readonly characters?: Readonly<Record<string, Variety>> } }).variety?.characters ?? {}) as Readonly<Record<string, Variety>>;

/** The faults of the data, in words. */
export function varietyFaults(characters: Readonly<Record<string, unknown>> = varieties, known?: readonly string[]): string[] {
  const faults: string[] = [];
  for (const [id, raw] of Object.entries(characters)) {
    const say = (text: string) => faults.push(`variety of "${id}": ${text}`);
    const words = (part: object | undefined, name: keyof typeof FIELDS) => {
      for (const field of Object.keys(part ?? {})) if (!field.startsWith("_") && !(FIELDS[name] as readonly string[]).includes(field)) say(`"${field}" is not a field of ${name}. It has: ${FIELDS[name].join(", ")}.`);
    };
    const colors = (list: readonly string[] | undefined, place: string, needed: boolean) => {
      if (list === undefined ? needed : list.length === 0) say(`${place} needs a list with one color or more.`);
      for (const color of list ?? []) if (!/^#[0-9a-f]{6}$/i.test(color)) say(`${place} has "${color}". Write a color like "#6fb58a".`);
    };
    const between = (value: Range | undefined, low: number, high: number, place: string) => {
      const [from, to] = typeof value === "number" ? [value, value] : (value ?? [low, high]);
      if (!(from >= low && to <= high && from <= to)) say(`${place} must be a number or a pair [low, high] from ${low} to ${high}.`);
    };
    if (known && !known.includes(id)) say("characters.json has no such character.");
    const entry = raw as Variety;
    words(entry, "variety");
    words(entry.shift, "shift");
    words(entry.fade, "fade");
    words(entry.paintGlow, "paintGlow");
    words(entry.size, "size");
    colors(entry.skin === undefined ? undefined : [entry.skin], "skin", false);
    colors(entry.colors, "colors", false);
    if (entry.keepPale && !(entry.keepPale.length === 2 && entry.keepPale[0] < entry.keepPale[1])) say("keepPale needs two brightness values, the lower one first.");
    between(entry.shift?.hueDegrees ?? 0, 0, 180, "shift.hueDegrees");
    between(entry.shift?.saturation ?? 0, 0, 1, "shift.saturation");
    between(entry.shift?.lightness ?? 0, 0, 1, "shift.lightness");
    if (entry.paintGlow) {
      colors([entry.paintGlow.color], "paintGlow", true);
      between(entry.paintGlow.glow ?? -1, 0, 2, "paintGlow.glow");
    }
    if (entry.fade) {
      colors(entry.fade.colors, "fade.colors", true);
      between(entry.fade.share, 0, 1, "fade.share");
      if (!Number.isFinite(entry.fade.fromMeters) || !Number.isFinite(entry.fade.toMeters) || entry.fade.fromMeters === entry.fade.toMeters) say("fade needs two different heights, fromMeters and toMeters.");
    }
    for (const [i, marks] of (entry.marks ?? []).entries()) {
      words(marks, "marks");
      if (!KINDS.includes(marks.kind)) say(`marks ${i + 1} has the kind "${marks.kind}". Use one of: ${KINDS.join(", ")}.`);
      if (marks.kind === "none") continue;
      colors(marks.colors, `marks ${i + 1}`, true);
      between(marks.sizeMeters, 0.01, 2, `sizeMeters of marks ${i + 1}`);
      for (const field of ["cover", "share", "glow"] as const) between(marks[field], 0, 1, `${field} of marks ${i + 1}`);
    }
    for (const [name, most] of Object.entries(MOST)) between(entry.size?.[name as keyof typeof MOST] ?? 0, 0, most, `size.${name}`);
  }
  return faults;
}
