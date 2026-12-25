// Sharing a link: the share button of an end screen, and the invitation to a room (ui/lobby.ts).
// A touch device opens its share sheet. A computer copies the link.

import game from "@game/data/game.json" with { type: "json" };

/** What happened to a link. "closed": the player closed the share sheet. "failed": the page must show the link. */
export type Shared = "sent" | "closed" | "copied" | "failed";

/** Opens the share sheet of a touch device, or copies `copy`. The share sheet gets the text and the address. */
export async function shareLink(text: string, url: string, copy: string): Promise<Shared> {
  if (matchMedia("(pointer: coarse)").matches && "share" in navigator) {
    try {
      await navigator.share({ title: game.title, text, url });
      return "sent";
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return "closed";
      console.warn("The share sheet did not open. The link goes to the clipboard.", error);
    }
  }
  try {
    await navigator.clipboard.writeText(copy);
    return "copied";
  } catch (error) {
    console.warn("The browser did not copy the link.", error);
    return "failed";
  }
}
