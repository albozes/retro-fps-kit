import { byId } from "./dom.ts";

/**
 * `true` when the game runs as an app from the Home Screen, without the browser bars.
 * The debug flag `app=on` forces it on a computer.
 */
export function isHomeScreenApp(): boolean {
  if (new URLSearchParams(location.search).get("app") === "on") return true;
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return standalone || matchMedia("(display-mode: standalone), (display-mode: fullscreen)").matches;
}

/**
 * Prepares the Home Screen app. It shows the "Reload game" button, because the app has no browser reload,
 * and it asks for the landscape lock. A phone that refuses the lock gets the "turn your phone" note
 * (style.css) when it is upright.
 */
export function startHomeScreenApp(): void {
  if (!isHomeScreenApp()) return;
  document.body.dataset.app = "";
  byId("reload").addEventListener("click", () => location.reload());
  const orientation = screen.orientation as ScreenOrientation & { lock?: (type: string) => Promise<void> };
  orientation.lock?.("landscape").catch((error: unknown) => {
    // iPhones refuse the lock. The manifest asks for landscape too, and the note covers an upright phone.
    console.warn("The browser did not lock the screen to landscape:", error);
  });
}
