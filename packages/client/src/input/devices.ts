import tuning from "../data/input.json" with { type: "json" };
import type { InputType, Look } from "./aimAssist.ts";
import { padKindOf } from "./padNames.ts";
import type { PadKind } from "./padNames.ts";
import { createRumbleGate } from "./rumble.ts";
import type { RumbleEffect } from "./rumble.ts";
import { cleanStick } from "./stick.ts";
import type { TouchFrame, TouchState } from "./touch.ts";

export type ButtonAction = "jump" | "fire" | "reload" | "run" | "crouch" | "interact" | "melee" | "heal" | "special";

/** The abstract actions of the menu screens. */
export type MenuAction = "up" | "down" | "left" | "right" | "confirm" | "back" | "info" | "previousPage" | "nextPage" | "erase";
const MENU_ACTIONS: readonly MenuAction[] = ["up", "down", "left", "right", "confirm", "back", "info", "previousPage", "nextPage", "erase"];
/** The menu actions that repeat while the player holds them, so a slider needs one long press and not twenty. */
const REPEATING: ReadonlySet<MenuAction> = new Set<MenuAction>(["up", "down", "left", "right", "erase"]);

/** The abstract actions of one frame. Game code reads only this record. */
export interface Actions {
  readonly moveRight: number;
  readonly moveForward: number;
  readonly look: Look;
  readonly held: Readonly<Record<ButtonAction, boolean>>;
}

/** The wish for another tool: a slot from 0, or some steps to the next (positive) or the previous one. */
export interface ToolWish {
  readonly slot?: number;
  readonly steps: number;
}

export interface DeviceSettings {
  /** The mouse sensitivity. */
  mouse: number;
  /** The controller sensitivity. */
  controller: number;
  /** The controller rumbles at shots and hits. */
  rumble: boolean;
}

type KeyboardAction = keyof typeof tuning.bindings.keyboard;
type ControllerAction = keyof typeof tuning.bindings.controller;

export const BUTTON_ACTIONS: readonly ButtonAction[] = ["jump", "fire", "reload", "run", "crouch", "interact", "melee", "heal", "special"];
const NO_BUTTONS: Readonly<Record<ButtonAction, boolean>> = {
  jump: false,
  fire: false,
  reload: false,
  run: false,
  crouch: false,
  interact: false,
  melee: false,
  heal: false,
  special: false,
};
const NO_ACTIONS: Actions = {
  moveRight: 0,
  moveForward: 0,
  look: { yaw: 0, pitch: 0 },
  held: NO_BUTTONS,
};

function buttons(holds: (action: ButtonAction) => boolean): Record<ButtonAction, boolean> {
  return Object.fromEntries(BUTTON_ACTIONS.map((action) => [action, holds(action)])) as Record<ButtonAction, boolean>;
}

/** The parts of a browser gamepad that the game reads. */
export interface PadState {
  readonly axes: readonly number[];
  readonly buttons: readonly { readonly pressed: boolean; readonly value: number }[];
}

function padHolds(pad: PadState, action: ControllerAction): boolean {
  return (tuning.bindings.controller[action] as number[]).some((index) => {
    const button = pad.buttons[index];
    return button !== undefined && (button.pressed || button.value > tuning.controller.triggerThreshold);
  });
}

/** Gives the menu actions that a controller holds: buttons, D-pad and the left stick. */
export function padMenuActions(pad: PadState): Set<MenuAction> {
  const held = new Set(MENU_ACTIONS.filter((action) => padHolds(pad, action)));
  const limit = tuning.controller.menuStickThreshold;
  const [x = 0, y = 0] = pad.axes;
  if (x <= -limit) held.add("left");
  if (x >= limit) held.add("right");
  if (y <= -limit) held.add("up");
  if (y >= limit) held.add("down");
  return held;
}

/** Converts the state of a controller into actions. */
export function readPad(pad: PadState, seconds: number, sensitivity: number): Actions {
  const move = cleanStick(pad.axes[0] ?? 0, pad.axes[1] ?? 0);
  const look = cleanStick(pad.axes[2] ?? 0, pad.axes[3] ?? 0, tuning.controller.lookCurve);
  return {
    moveRight: move.x,
    moveForward: -move.y || 0,
    look: {
      yaw: -look.x * tuning.controller.yawRadiansPerSecond * sensitivity * seconds || 0,
      pitch: -look.y * tuning.controller.pitchRadiansPerSecond * sensitivity * seconds || 0,
    },
    held: buttons((action) => padHolds(pad, action)),
  };
}

/** Converts the touch input of one frame into actions. */
export function readTouch(touch: TouchFrame, sensitivity: number): Actions {
  const turn = tuning.touch.radiansPerPixel * sensitivity;
  return {
    moveRight: touch.moveRight,
    moveForward: touch.moveForward,
    look: { yaw: -touch.lookX * turn || 0, pitch: -touch.lookY * turn || 0 },
    held: touch.held,
  };
}

const isUsed = (actions: Actions) =>
  actions.moveRight !== 0 ||
  actions.moveForward !== 0 ||
  actions.look.yaw !== 0 ||
  actions.look.pitch !== 0 ||
  BUTTON_ACTIONS.some((action) => actions.held[action]);

/** Reads the keyboard, the mouse, the controllers and the touch controls. No other module reads a device. */
export class Devices {
  readonly settings: DeviceSettings;
  /** The fingers on the touch controls. Only a touch device has them. */
  touch: TouchState | undefined;
  /** The device that the player used last. */
  inputType: InputType = "mouse";
  private readonly keys = new Set<string>();
  private mouseX = 0;
  private mouseY = 0;
  private menuHeld = false;
  /** The held menu actions, and the time in seconds when each one repeats. */
  private menuActionsHeld = new Map<MenuAction, number>();
  /**
   * The crouch is a toggle on the keyboard and on the controller: a press of C or a click of the left stick goes
   * down, the next press stands up. A run or a jump ends the crouch.
   */
  private crouchOn = false;
  private crouchHeld = false;
  private toolSlot: number | undefined;
  private toolSteps = 0;
  /** The direction that a controller held for another tool in the last frame. */
  private toolPad = 0;
  /** The index of the controller that the player used last. Only this one rumbles. */
  private usedPad: number | undefined;
  /** The kind of the controller that the player used last. It decides the button names on the screen. */
  padKind: PadKind = "xbox";
  private readonly rumbleStarts = createRumbleGate();

  constructor(settings: DeviceSettings) {
    this.settings = settings;
    window.addEventListener("keydown", (event) => {
      this.keys.add(event.code);
      const slot = tuning.bindings.keyboard.tools.indexOf(event.code);
      if (slot >= 0 && !event.repeat) this.toolSlot = slot;
      // Space and the arrow keys must not scroll the page during play.
      if (document.pointerLockElement && this.isBound(event.code)) event.preventDefault();
    });
    window.addEventListener("keyup", (event) => this.keys.delete(event.code));
    window.addEventListener("mousedown", (event) => this.keys.add(`Mouse${event.button}`));
    window.addEventListener("mouseup", (event) => this.keys.delete(`Mouse${event.button}`));
    window.addEventListener("mousemove", (event) => {
      if (!document.pointerLockElement) return;
      this.mouseX += event.movementX;
      this.mouseY += event.movementY;
    });
    window.addEventListener("wheel", (event) => {
      if (document.pointerLockElement && event.deltaY !== 0) this.toolSteps = Math.sign(event.deltaY);
    }, { passive: true });
    window.addEventListener("blur", () => this.release());
  }

  /** Forgets all held keys. Without this step, a key stays held when the window loses the focus. */
  release(): void {
    this.keys.clear();
    this.touch?.release();
    this.crouchOn = false;
    this.mouseX = 0;
    this.mouseY = 0;
  }

  read(seconds: number): Actions {
    const keyboard = this.readKeyboardAndMouse();
    const pads = this.pads().map((pad) => ({ index: pad.index, actions: readPad(pad, seconds, this.settings.controller) }));
    const used = pads.find(({ actions }) => isUsed(actions));
    if (used) this.usedPad = used.index;
    const pad = used?.actions ?? NO_ACTIONS;
    // The mouse sensitivity also sets the touch look speed. Both drag the view by screen pixels.
    const touch = this.touch ? readTouch(this.touch.read(), this.settings.mouse) : NO_ACTIONS;
    if (isUsed(pad)) this.inputType = "controller";
    else if (isUsed(touch)) this.inputType = "touch";
    else if (isUsed(keyboard)) this.inputType = "mouse";
    const crouchHeld = keyboard.held.crouch || pad.held.crouch;
    if (crouchHeld && !this.crouchHeld) this.crouchOn = !this.crouchOn;
    this.crouchHeld = crouchHeld;
    if (keyboard.held.run || keyboard.held.jump || pad.held.run || pad.held.jump) this.crouchOn = false;
    return {
      moveRight: keyboard.moveRight || pad.moveRight || touch.moveRight,
      moveForward: keyboard.moveForward || pad.moveForward || touch.moveForward,
      look: {
        yaw: keyboard.look.yaw + pad.look.yaw + touch.look.yaw,
        pitch: keyboard.look.pitch + pad.look.pitch + touch.look.pitch,
      },
      held: buttons(
        (action) =>
          (action === "crouch" ? this.crouchOn : keyboard.held[action] || pad.held[action]) ||
          touch.held[action],
      ),
    };
  }

  /** Gives the wish for another tool since the last call. Call it once per frame. */
  toolWish(): ToolWish {
    const pads = this.pads();
    const pad = Number(pads.some((one) => padHolds(one, "nextTool"))) - Number(pads.some((one) => padHolds(one, "previousTool")));
    const steps = this.toolSteps + (pad !== this.toolPad ? pad : 0) + (this.touch?.toolTapped() ? 1 : 0);
    const wish = { steps, ...(this.toolSlot === undefined ? {} : { slot: this.toolSlot }) };
    this.toolPad = pad;
    this.toolSteps = 0;
    this.toolSlot = undefined;
    return wish;
  }

  /** Rumbles the controller, when the player uses one. A browser or a controller without motors does nothing. */
  rumble(effect: RumbleEffect): void {
    if (!this.settings.rumble || this.inputType !== "controller") return;
    const motors = this.pads().find((pad) => pad.index === this.usedPad)?.vibrationActuator;
    // Firefox and old browsers have no `playEffect`.
    if (typeof motors?.playEffect !== "function" || !this.rumbleStarts(effect, performance.now() / 1000)) return;
    motors
      .playEffect("dual-rumble", { duration: effect.seconds * 1000, strongMagnitude: effect.strong, weakMagnitude: effect.weak })
      .catch((error: unknown) => console.warn("The controller did not rumble.", error));
  }

  /** Gives `true` once for each press of the menu button. */
  menuPressed(): boolean {
    const held = this.pads().some((pad) => padHolds(pad, "menu"));
    const pressed = held && !this.menuHeld;
    this.menuHeld = held;
    return pressed;
  }

  /**
   * Gives each menu action once for each press on a controller. A held direction repeats.
   * `inMenu`: a menu is open. A stick that the player holds from the game into a menu does not repeat there.
   */
  menuActionsPressed(inMenu: boolean): MenuAction[] {
    const now = performance.now() / 1000;
    const { delaySeconds, everySeconds } = tuning.controller.menuRepeat;
    const pressed: MenuAction[] = [];
    const held = new Map<MenuAction, number>();
    for (const action of new Set(this.pads().flatMap((pad) => this.menuActionsOf(pad)))) {
      let repeatAt = this.menuActionsHeld.get(action);
      if (repeatAt === undefined) {
        pressed.push(action);
        repeatAt = REPEATING.has(action) ? now + delaySeconds : Infinity;
      } else if (inMenu && now >= repeatAt) {
        pressed.push(action);
        repeatAt = now + everySeconds;
      }
      held.set(action, inMenu ? repeatAt : Infinity);
    }
    this.menuActionsHeld = held;
    if (pressed.length > 0) this.inputType = "controller";
    return pressed;
  }

  private menuActionsOf(pad: Gamepad): MenuAction[] {
    const actions = [...padMenuActions(pad)];
    if (actions.length > 0) this.padKind = padKindOf(pad.id);
    return actions;
  }

  private pads(): Gamepad[] {
    // A window without the focus must not react. Two windows can be open on one computer.
    if (!document.hasFocus()) return [];
    return navigator.getGamepads().filter((pad) => pad !== null && pad.connected) as Gamepad[];
  }

  private isBound(code: string): boolean {
    return Object.values(tuning.bindings.keyboard).some((codes) => (codes as string[]).includes(code));
  }

  private readKeyboardAndMouse(): Actions {
    const held = (action: KeyboardAction) =>
      (tuning.bindings.keyboard[action] as string[]).some((code) => this.keys.has(code));
    const turn = tuning.mouse.radiansPerPixel * this.settings.mouse;
    const look = { yaw: -this.mouseX * turn || 0, pitch: -this.mouseY * turn || 0 };
    this.mouseX = 0;
    this.mouseY = 0;
    return {
      moveRight: Number(held("moveRight")) - Number(held("moveLeft")),
      moveForward: Number(held("moveForward")) - Number(held("moveBack")),
      look,
      held: buttons(held),
    };
  }
}
