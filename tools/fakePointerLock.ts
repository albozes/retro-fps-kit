/**
 * Replaces the pointer lock of the browser with a fake, in the page.
 * A real lock takes the mouse cursor of the Mac, also from a headless browser.
 * The fake keeps the rule that a lock needs a click or a key press first.
 */
export function fakePointerLock(): void {
  let locked: Element | null = null;
  const change = (element: Element | null) => {
    if (locked === element) return;
    locked = element;
    setTimeout(() => document.dispatchEvent(new Event("pointerlockchange")));
  };
  Object.defineProperty(Document.prototype, "pointerLockElement", { configurable: true, get: () => locked });
  Element.prototype.requestPointerLock = function (this: Element) {
    if (!navigator.userActivation.isActive) {
      return Promise.reject(new DOMException("A pointer lock needs a user action.", "NotAllowedError"));
    }
    change(this);
    return Promise.resolve();
  };
  Document.prototype.exitPointerLock = () => change(null);
}
