import type { MenuAction } from "../input/devices.ts";
import type { PadHint } from "./padHints.ts";

/** A slider value one step up (`direction` 1) or down (-1), inside its limits. */
export function stepValue(value: number, min: number, max: number, step: number, direction: 1 | -1): number {
  const next = value + direction * step;
  // Snap to the step grid, so float sums do not drift (0.1 + 0.2).
  const snapped = min + Math.round((next - min) / step) * step;
  return Math.min(max, Math.max(min, Number(snapped.toFixed(6))));
}

/** The next index in a list of `count` items, with wrap at both ends. -1 means "nothing chosen". */
export function nextIndex(index: number, count: number, direction: 1 | -1): number {
  if (count === 0) return -1;
  if (index < 0) return direction > 0 ? 0 : count - 1;
  return (index + direction + count) % count;
}

type Control = (HTMLButtonElement | HTMLInputElement | HTMLSelectElement) | HTMLElement;

/**
 * The controls of the sheet that a controller can reach, in page order. A row of tabs is one stop: only the chosen
 * tab is in the list. A picker (`role="spinbutton"`) is one stop too: left and right press its arrows. The controls of a closed tab page (`inert`) are not in the list.
 */
function controls(root: HTMLElement): Control[] {
  return [...root.querySelectorAll<Control>('button, input, select, [role="spinbutton"]')].filter(
    (control) =>
      // `:disabled` also counts a control in a disabled fieldset (the rules of a room for a guest).
      !control.matches(":disabled") &&
      !control.parentElement?.closest('[role="spinbutton"]') &&
      control.getClientRects().length > 0 &&
      !control.closest("[inert]") &&
      !(control.getAttribute("role") === "tab" && control.getAttribute("aria-selected") !== "true"),
  );
}

/** Chooses the next (`direction` 1) or the previous (-1) tab in the tab row of `tab`, with wrap. Gives the new tab. */
export function stepTab(tab: HTMLElement, direction: 1 | -1): HTMLElement | undefined {
  const row = tab.closest('[role="tablist"]');
  if (!row) return undefined;
  const tabs = [...row.querySelectorAll<HTMLElement>('[role="tab"]')];
  const next = tabs[nextIndex(tabs.indexOf(tab), tabs.length, direction)];
  next?.click();
  next?.focus();
  return next;
}

/** The chosen tab of the visible tab row in the sheet. */
function chosenTab(root: HTMLElement): HTMLElement | undefined {
  return [...root.querySelectorAll<HTMLElement>('[role="tab"][aria-selected="true"]')].find((tab) => tab.getClientRects().length > 0);
}

/** The tabs of the row stand one below the other. A narrow window puts the same tabs side by side. */
export function isColumn(tabs: readonly HTMLElement[]): boolean {
  const [first, second] = tabs;
  return first !== undefined && second !== undefined && second.getBoundingClientRect().top >= first.getBoundingClientRect().bottom;
}

/**
 * Moves through a sheet with a column of tabs, as the player sees it: the buttons at the left, the page in the
 * middle, the tabs at the right. Gives `true` when it used the action. The other actions go through the list of controls.
 */
function navigateColumn(list: readonly Control[], current: Control, tab: HTMLElement, tabs: readonly HTMLElement[], action: MenuAction): boolean {
  const page = document.getElementById(tab.getAttribute("aria-controls") ?? "");
  if (current === tab) {
    if (action === "up" || action === "down") {
      const next = tabs.indexOf(tab) + (action === "up" ? -1 : 1);
      if (next >= 0 && next < tabs.length) stepTab(tab, action === "up" ? -1 : 1);
      return true;
    }
    if (action === "left" || action === "confirm") list.find((control) => page?.contains(control))?.focus();
    return true;
  }
  // Left and right change the value of these controls.
  if (current instanceof HTMLSelectElement || (current instanceof HTMLInputElement && current.type === "range")) return false;
  if (action === "right") {
    tab.focus();
    return true;
  }
  if (action === "left") {
    if (page?.contains(current)) list[0]?.focus();
    return true;
  }
  return false;
}

/**
 * Moves the controller through a sheet of buttons, sliders, a select and a checkbox.
 * Up and down choose a control. Left and right change a slider, the select or the tab, or choose on a row of buttons.
 * Confirm presses a button, turns a checkbox or takes the next choice of a select. The page buttons (LB and RB) change
 * the tab from each control. In a column of tabs, up and down change the tab (`navigateColumn`). Gives `true` when it used the action.
 */
export function navigateSheet(root: HTMLElement, action: MenuAction): boolean {
  const tab = chosenTab(root);
  if (action === "previousPage" || action === "nextPage") {
    if (tab) stepTab(tab, action === "previousPage" ? -1 : 1);
    return tab !== undefined;
  }
  const list = controls(root);
  const index = list.indexOf(document.activeElement as Control);
  const current = list[index];
  if (!current) {
    // The first press only shows where the focus is. Confirm also presses the first control.
    list[0]?.focus();
    if (action === "confirm" && list[0]) press(list[0]);
    return list.length > 0;
  }
  const tabs = [...(tab?.closest('[role="tablist"]')?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])];
  if (tab && isColumn(tabs) && navigateColumn(list, current, tab, tabs, action)) return true;
  const direction = action === "up" || action === "left" ? -1 : 1;
  if (action === "up" || action === "down") {
    list[nextIndex(index, list.length, direction)]?.focus();
    return true;
  }
  if (action === "left" || action === "right") {
    if (current.getAttribute("role") === "tab") {
      stepTab(current, direction);
      return true;
    }
    if (current.getAttribute("role") === "spinbutton") {
      current.querySelector<HTMLElement>(`[data-step="${direction}"]`)?.click();
      return true;
    }
    if (current instanceof HTMLInputElement && current.type === "range") {
      const step = Number(current.step) || (Number(current.max) - Number(current.min)) / 20;
      const value = stepValue(Number(current.value), Number(current.min), Number(current.max), step, direction);
      if (value !== Number(current.value)) {
        current.value = String(value);
        current.dispatchEvent(new Event("input", { bubbles: true }));
      }
      return true;
    }
    if (current instanceof HTMLSelectElement) {
      const chosen = Math.min(current.options.length - 1, Math.max(0, current.selectedIndex + direction));
      if (chosen !== current.selectedIndex) {
        current.selectedIndex = chosen;
        current.dispatchEvent(new Event("change", { bubbles: true }));
      }
      return true;
    }
    list[nextIndex(index, list.length, direction)]?.focus();
    return true;
  }
  if (action === "confirm") {
    press(current);
    return true;
  }
  return false;
}

/** What the controller does at the focused control of the sheet. It names the same keys that `navigateSheet` reads. */
export function sheetHints(root: HTMLElement): PadHint[] {
  const tab = chosenTab(root);
  const current = controls(root).find((control) => control === document.activeElement);
  const choose: PadHint = { keys: ["vertical"], label: "Choose" };
  const pages: PadHint[] = tab ? [{ keys: ["previousPage", "nextPage"], label: "Change page" }] : [];
  if (!current) return [choose, ...pages];
  if (current === tab) {
    const tabs = [...(tab.closest('[role="tablist"]')?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])];
    if (isColumn(tabs)) return [{ keys: ["vertical"], label: "Change page" }, { keys: ["confirm"], label: "Open page" }];
    return [choose, { keys: ["horizontal"], label: "Change page" }];
  }
  if (current.getAttribute("role") === "spinbutton" || current instanceof HTMLSelectElement) return [choose, { keys: ["horizontal"], label: "Change" }, ...pages];
  if (current instanceof HTMLInputElement) {
    if (current.type === "range") return [choose, { keys: ["horizontal"], label: "Adjust" }, ...pages];
    if (current.type === "checkbox") return [choose, { keys: ["confirm"], label: current.checked ? "Turn off" : "Turn on" }, ...pages];
    return [choose, { keys: ["confirm"], label: "Type" }];
  }
  return [choose, { keys: ["confirm"], label: "Select" }, ...pages];
}

function press(control: Control): void {
  if (control instanceof HTMLButtonElement) control.click();
  else if (control instanceof HTMLInputElement && control.type === "checkbox") {
    control.checked = !control.checked;
    control.dispatchEvent(new Event("change", { bubbles: true }));
  } else if (control instanceof HTMLSelectElement) {
    control.selectedIndex = nextIndex(control.selectedIndex, control.options.length, 1);
    control.dispatchEvent(new Event("change", { bubbles: true }));
  }
}
