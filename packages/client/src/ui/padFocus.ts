/** The controller hints (`body[data-pad]` in style.css) show from a controller press until the next key or mouse move. */
export function showPadHints(): void {
  document.body.dataset.pad = "";
}
window.addEventListener("pointermove", () => delete document.body.dataset.pad);
window.addEventListener("keydown", () => delete document.body.dataset.pad, { capture: true });

/**
 * Shows the focus mark after a controller press. A browser shows `:focus-visible` after a key press, but not after a
 * mouse click. A controller press is neither, so after one click the controller moved an invisible focus.
 * The focus option `focusVisible` turns the mark on again (Chromium, Firefox and WebKit).
 */
export function showPadFocus(): void {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || active === document.body || active.matches(":focus-visible")) return;
  // A focus call on the focused element does nothing, so the element loses the focus for a moment.
  active.blur();
  active.focus({ focusVisible: true, preventScroll: true });
}
