/**
 * Keeps the sound of an audio context on, also on an iPhone.
 *
 * - A browser starts audio only after an input of the player. Safari on a phone does not count the start of
 *   a touch (`pointerdown`), only its end (`pointerup`, `touchend`, `click`). So each of these inputs tries again.
 * - An iPhone stops the context after a call, a lock of the screen or a change of app. Its state is then
 *   "interrupted", not "suspended". Each input and each return to the page starts it again.
 */
const INPUTS = ["pointerdown", "pointerup", "touchend", "click", "keydown"] as const;

export function keepRunning(context: AudioContext): () => void {
  const resume = () => {
    if (context.state === "running" || context.state === "closed") return;
    context.resume().catch((error: unknown) => {
      // The browser refuses before the first input of the player. The next input tries again.
      console.warn("The browser did not start the audio:", error);
    });
  };
  for (const input of INPUTS) window.addEventListener(input, resume, { capture: true, passive: true });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) resume();
  });
  return resume;
}

/**
 * The ring switch of an iPhone mutes a web page with game audio ("ambient"). A game that the player started
 * must sound, like a video. The audio session type "playback" tells Safari this. Other browsers have no
 * audio session and need none.
 */
export function playWithRingerOff(): void {
  const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
  if (session) session.type = "playback";
}
