/**
 * Resolves when the page has loaded its pictures (the load event: the menu art, the covers, the fonts), or at the
 * first click, tap or key, whichever comes first.
 * The sounds and the music load after it. A browser plays no sound before the first input, and on a slow phone line
 * the audio files took the line from the menu pictures.
 */
export const picturesLoaded: Promise<void> = new Promise((resolve) => {
  if (document.readyState === "complete") {
    resolve();
    return;
  }
  addEventListener("load", () => resolve(), { once: true });
  for (const type of ["pointerdown", "keydown"] as const) addEventListener(type, () => resolve(), { once: true, capture: true });
});
