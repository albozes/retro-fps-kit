// The first import of main.ts. A fault in the data can stop the other imports, for example a character that extends a
// name that does not exist. Then main.ts never runs, and this file shows the error in place of an empty page.
import { startErrorText } from "./ui/startError.ts";

function show(event: ErrorEvent): void {
  const box = document.getElementById("error");
  if (!box) return;
  box.textContent = startErrorText(event.error ?? event.message, undefined);
  box.hidden = false;
}

window.addEventListener("error", show);

/** The imports are done. From here, main.ts shows the errors. */
export function started(): void {
  window.removeEventListener("error", show);
}
