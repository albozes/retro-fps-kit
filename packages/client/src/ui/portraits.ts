import { pictures } from "@game/data/files.ts";

/** The HUD portrait of a character id (`game/data/characters.json`). */
export function portraitUrl(character: string): string | undefined {
  const url = pictures[`portraits/${character}.webp`];
  // A game without portraits shows only the color of the player.
  if (!url && !Object.keys(pictures).some((path) => path.startsWith("portraits/"))) return undefined;
  if (!url) throw new Error(`The character "${character}" has no portrait. Add it to the portraits in game/data/files.ts.`);
  return url;
}
