// A phone browser without its bars. A page from the Home Screen has none (homeScreen.ts).
import { byId } from "./dom.ts";
import { isHomeScreenApp } from "./homeScreen.ts";

/** Safari draws some pixels of its own at the edge, so the page counts as full from this many pixels less on. */
const TOLERANCE_PIXELS = 24;

/** A finger that moves up this far on the sheet made the swipe. */
const SWIPE_PIXELS = 40;

/** Safari moves its bars away for some time after the finger lifts. */
const SETTLE_MILLISECONDS = 800;

/** The nearest box around `target` that the finger can scroll. */
function scrollBox(target: EventTarget | null): Element | undefined {
  for (let element = target instanceof Element ? target : null; element; element = element.parentElement) {
    if (element.scrollHeight > element.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(element).overflowY)) return element;
  }
  return undefined;
}

/**
 * Takes the bars of a phone browser away.
 *
 * A browser with the Fullscreen API (Android, iPad): each tap in a menu asks for the full screen, and then for the
 * landscape lock.
 *
 * An iPhone browser has no Fullscreen API for a page (measured in iOS 27.2). It hides its bars when the page scrolls up.
 * So the page is taller than the screen (`data-tall`, style.css), and a sheet asks for one swipe. After it, no touch
 * scrolls the page, and the bars stay away. The sheet goes after each swipe, also when the browser reports a lower page
 * than the screen (a page zoom, or bars that stay). It comes back with the bars, but not over a match.
 * The debug flag `bars=on` shows the sheet on a computer.
 */
export function startFullScreen(inMatch: () => boolean): void {
  if (isHomeScreenApp()) return;
  const root = document.documentElement;
  if (typeof root.requestFullscreen === "function" && new URLSearchParams(location.search).get("bars") !== "on") {
    document.addEventListener("click", (event) => {
      // A text field opens the keyboard. A change of the screen would close it.
      if (document.fullscreenElement || (event.target instanceof Element && event.target.closest("input, select, label"))) return;
      root
        .requestFullscreen({ navigationUI: "hide" })
        .then(() => (screen.orientation as ScreenOrientation & { lock?: (type: string) => Promise<void> }).lock?.("landscape"))
        .catch((error: unknown) => console.warn("The browser did not give the full screen:", error));
    });
    return;
  }

  const sheet = byId("swipe-sheet");
  let declined = false;
  /** From this page height on, the bars are away. A swipe sets it to what this browser gives. */
  let full = Math.min(screen.width, screen.height) - TOLERANCE_PIXELS;
  root.dataset.tall = "";
  const update = () => {
    const landscape = innerWidth > innerHeight;
    const bars = innerHeight < full;
    const typing = document.activeElement instanceof HTMLInputElement && document.activeElement.type === "text";
    sheet.hidden = declined || !landscape || !bars || typing || inMatch();
  };
  for (const id of ["swipe-skip", "swipe-close"]) {
    byId(id).addEventListener("click", () => {
      declined = true;
      update();
    });
  }
  let from: number | undefined;
  let to = 0;
  sheet.addEventListener("touchstart", ({ touches }) => (from = to = touches[0]!.clientY), { passive: true });
  sheet.addEventListener("touchmove", ({ touches }) => (to = touches[0]!.clientY), { passive: true });
  for (const type of ["touchend", "touchcancel"] as const) {
    sheet.addEventListener(type, () => {
      const swiped = from !== undefined && from - to >= SWIPE_PIXELS;
      from = undefined;
      if (!swiped) return;
      setTimeout(() => {
        if (innerWidth > innerHeight) full = Math.min(full, innerHeight - TOLERANCE_PIXELS);
        update();
      }, SETTLE_MILLISECONDS);
    });
  }
  document.addEventListener(
    "touchmove",
    (event) => {
      if (!sheet.hidden) return;
      // Two fingers never zoom. One finger scrolls only a box, never the page.
      const range = event.target instanceof HTMLInputElement && event.target.type === "range";
      if (event.cancelable && (event.touches.length > 1 || (!range && !scrollBox(event.target)))) event.preventDefault();
    },
    { passive: false },
  );
  addEventListener("resize", update);
  addEventListener("focusout", () => setTimeout(update, 0));
  // A match ends or a menu opens without a resize of the window.
  setInterval(update, 500);
  update();
}
