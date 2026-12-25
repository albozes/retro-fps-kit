import tuning from "../data/input.json" with { type: "json" };
import { BUTTON_ACTIONS } from "../input/devices.ts";
import { TouchState } from "../input/touch.ts";
import type { TouchRole } from "../input/touch.ts";
import { byId } from "./dom.ts";
import type { Special } from "./hud.ts";

const ROLES: ReadonlySet<string> = new Set<TouchRole>(["move", "look", "tool", ...BUTTON_ACTIONS]);

function isRole(value: string | undefined): value is TouchRole {
  return value !== undefined && ROLES.has(value);
}

/**
 * The touch controls on top of the game: a floating move stick on the left, look on the right,
 * and buttons for fire, jump, reload, crouch and pause. The prompt of the HUD is a button too.
 * The fingers go to a `TouchState`.
 */
export class TouchControls {
  readonly state = new TouchState();
  private readonly root = byId("touch");
  private readonly stick = byId("touch-stick");
  private readonly knob = byId("touch-knob");
  private readonly buttons = [...this.root.querySelectorAll<HTMLElement>(".touch-button[data-role]")];

  constructor(onPause: () => void) {
    document.body.dataset.touch = "";
    this.stick.style.setProperty("--stick-radius", `${tuning.touch.stick.radius}px`);
    this.root.addEventListener("pointerdown", (event) => {
      const element = (event.target as HTMLElement).closest<HTMLElement>("[data-role]");
      const role = element?.dataset.role;
      if (!element || !isRole(role)) return;
      event.preventDefault();
      // The element keeps the finger, also when it slides off. The move events still reach the root.
      element.setPointerCapture(event.pointerId);
      this.state.down(event.pointerId, role, event.clientX, event.clientY);
    });
    this.root.addEventListener("pointermove", (event) => this.state.move(event.pointerId, event.clientX, event.clientY));
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
      this.root.addEventListener(type, (event) => this.state.up(event.pointerId));
    }
    // Without this step, a tap also sends mouse events (a mouse click fires) and a double tap zooms the page.
    this.root.addEventListener("touchstart", (event) => event.preventDefault(), { passive: false });
    document.addEventListener("gesturestart", (event) => event.preventDefault());
    // The touchstart step above stops the click event, so the pause button reacts to the lift of the finger.
    byId("touch-pause").addEventListener("pointerup", onPause);
  }

  /** Shows the controls during play. Hidden controls let go of all fingers. */
  set visible(visible: boolean) {
    if (this.root.hidden === !visible) return;
    this.root.hidden = !visible;
    if (!visible) this.state.release();
  }

  /**
   * Shows the `interact` prompt as a button (`Hud.prompt`). `undefined`
   * hides it. A tap sends `interact`. While the button shows, the HUD prompt hides (style.css).
   */
  showInteract(text: string | undefined): void {
    const button = byId("touch-interact");
    if (text !== undefined && button.textContent !== text) button.textContent = text;
    button.hidden = text === undefined;
  }

  /** Shows the button for the next tool, when the player carries more than one. */
  showTools(count: number): void {
    byId("touch-tool").hidden = count < 2;
  }

  /** Shows the button for a kept restoring item. */
  showHeal(shown: boolean): void {
    byId("touch-heal").hidden = !shown;
  }

  /** Shows the special button of a module when it is ready. */
  showSpecial(special: Special | undefined): void {
    const button = byId("touch-special");
    const ready = special?.charge === 1;
    if (ready && button.dataset.icon !== special.icon) {
      button.dataset.icon = byId<HTMLImageElement>("touch-special-face").src = special.icon;
      button.ariaLabel = special.label;
    }
    button.hidden = !ready;
  }

  /** Draws the stick and the pressed buttons. Call it once per frame. */
  update(): void {
    if (this.root.hidden) return;
    const stick = this.state.stick();
    this.stick.hidden = !stick;
    if (stick) {
      this.stick.style.translate = `${stick.originX}px ${stick.originY}px`;
      this.knob.style.translate = `${stick.x - stick.originX}px ${stick.y - stick.originY}px`;
      this.stick.toggleAttribute("data-run", stick.run);
    }
    for (const button of this.buttons) {
      const role = button.dataset.role;
      button.toggleAttribute("data-held", isRole(role) && role !== "move" && role !== "look" && role !== "tool" && this.state.holds(role));
    }
  }
}
