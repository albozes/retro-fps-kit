/**
 * Keeps an open game current. A Home Screen app stays in memory for days, so it never loads the page again by itself.
 * When the player returns to the game or to its menus, this reads the page from the web host again. A new upload
 * names a new program file there. The game then loads again, but only in the menus, never during a mission.
 */

/** The program file that a page names: the `src` of its first module script. `undefined` when it has none. */
export function programOf(html: string): string | undefined {
  const tag = /<script\b[^>]*\btype="module"[^>]*>/.exec(html)?.[0];
  return tag === undefined ? undefined : /\bsrc="([^"]+)"/.exec(tag)?.[1];
}

/** The file name of an address, without its folders and its query. */
function fileName(address: string): string {
  return address.split(/[?#]/)[0]!.split("/").pop()!;
}

export interface UpdateWatch {
  /** Reads the page again. Call this when the menus open. */
  check(): void;
}

/**
 * Starts the watch. `inMenus` says if a reload is safe now. The watch also checks each time the page shows again.
 */
export function watchForUpdate(inMenus: () => boolean): UpdateWatch {
  const running = document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.getAttribute("src");
  const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  const reloaded = navigation?.type === "reload";
  let busy = false;

  async function check(): Promise<void> {
    if (running == null || busy || !inMenus()) return;
    busy = true;
    try {
      const response = await fetch(location.pathname, { cache: "no-store" });
      if (!response.ok) return;
      const latest = programOf(await response.text());
      if (latest === undefined || fileName(latest) === fileName(running)) return;
      if (reloaded) {
        // This page is the result of a reload and it is still old: a cache on the way holds the old page.
        // A second reload would not help and can loop.
        console.warn("The web host has a newer game, but a reload still gives the old page.");
        return;
      }
      if (inMenus()) location.reload();
    } catch (error) {
      // No network is usual for a game that is loaded already. The next check tries again.
      console.warn("The update check found no answer:", error);
    } finally {
      busy = false;
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void check();
  });
  return { check: () => void check() };
}
