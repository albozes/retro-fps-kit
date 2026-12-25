import tuning from "../data/input.json" with { type: "json" };
import type { ButtonAction } from "./devices.ts";

/** What a finger does: it moves, it looks, or it holds a button. */
export type TouchRole = "move" | "look" | "tool" | ButtonAction;

/** The roles that turn the view while the finger drags. The fire button aims while it fires. */
const LOOKS: ReadonlySet<TouchRole> = new Set(["look", "fire"]);

interface Contact {
  readonly role: TouchRole;
  /** The center of the stick. It follows a finger that goes too far. */
  originX: number;
  originY: number;
  x: number;
  y: number;
}

/** The move stick, in screen pixels and as a value. */
export interface StickView {
  readonly originX: number;
  readonly originY: number;
  readonly x: number;
  readonly y: number;
  /** Right is positive. Length 1 at most. */
  readonly moveRight: number;
  /** Forward is positive. Length 1 at most. */
  readonly moveForward: number;
  readonly run: boolean;
}

/** The touch input of one frame. */
export interface TouchFrame {
  readonly moveRight: number;
  readonly moveForward: number;
  /** The look drag since the last frame, in screen pixels. */
  readonly lookX: number;
  readonly lookY: number;
  readonly held: Readonly<Record<ButtonAction, boolean>>;
}

/**
 * The state of the fingers on the touch controls. It does not read the DOM.
 * The left side is a floating stick. The right side turns the view. Crouch is a toggle.
 */
export class TouchState {
  private readonly contacts = new Map<number, Contact>();
  private lookX = 0;
  private lookY = 0;
  private crouch = false;
  private tool = false;
  /** The buttons that a finger touched since the last frame. A tap that ends before the next frame still counts once. */
  private readonly taps = new Set<TouchRole>();

  down(id: number, role: TouchRole, x: number, y: number): void {
    // Only one finger moves. A second finger on the left side looks.
    const used = role === "move" && this.contactWith("move") ? "look" : role;
    if (used === "tool") this.tool = true;
    if (used === "crouch") this.crouch = !this.crouch;
    this.contacts.set(id, { role: used, originX: x, originY: y, x, y });
    this.taps.add(used);
  }

  move(id: number, x: number, y: number): void {
    const contact = this.contacts.get(id);
    if (!contact) return;
    if (LOOKS.has(contact.role)) {
      this.lookX += x - contact.x;
      this.lookY += y - contact.y;
    }
    contact.x = x;
    contact.y = y;
    if (contact.role === "move") follow(contact);
  }

  up(id: number): void {
    this.contacts.delete(id);
  }

  /** Lets go of all fingers. The crouch toggle stays. */
  release(): void {
    this.contacts.clear();
    this.lookX = 0;
    this.lookY = 0;
    this.taps.clear();
  }

  /** The move stick, or `undefined` when no finger moves. */
  stick(): StickView | undefined {
    const contact = this.contactWith("move");
    if (!contact) return undefined;
    const { radius, deadZone, runRatio } = tuning.touch.stick;
    const dx = contact.x - contact.originX;
    const dy = contact.y - contact.originY;
    const reach = Math.hypot(dx, dy) / radius;
    const strength = reach <= deadZone ? 0 : Math.min(1, (reach - deadZone) / (1 - deadZone));
    const length = Math.hypot(dx, dy) || 1;
    // A push past the ring, mostly to the front, runs.
    const run = reach >= runRatio && -dy > Math.abs(dx);
    return {
      originX: contact.originX,
      originY: contact.originY,
      x: contact.x,
      y: contact.y,
      moveRight: (dx / length) * strength || 0,
      moveForward: (-dy / length) * strength || 0,
      run,
    };
  }

  /** `true` while a finger holds the button. Crouch gives the toggle state. */
  holds(action: ButtonAction): boolean {
    if (action === "crouch") return this.crouch;
    if (action === "run") return this.stick()?.run ?? false;
    return [...this.contacts.values()].some((contact) => contact.role === action);
  }

  /** A finger holds the button now, or tapped it since the last frame. */
  private pressed(action: ButtonAction): boolean {
    return this.holds(action) || this.taps.has(action);
  }

  /** `true` once after a tap on the button for the next tool. */
  toolTapped(): boolean {
    const tapped = this.tool;
    this.tool = false;
    return tapped;
  }

  /** Gives the input of this frame. The look drag starts again from zero. */
  read(): TouchFrame {
    const stick = this.stick();
    // A run or a jump ends the crouch, as on the controller.
    if (this.holds("run") || this.holds("jump")) this.crouch = false;
    const frame: TouchFrame = {
      moveRight: stick?.moveRight ?? 0,
      moveForward: stick?.moveForward ?? 0,
      lookX: this.lookX,
      lookY: this.lookY,
      held: {
        jump: this.pressed("jump"),
        fire: this.pressed("fire"),
        reload: this.pressed("reload"),
        run: this.holds("run"),
        crouch: this.crouch,
        interact: this.pressed("interact"),
        melee: this.pressed("melee"),
        heal: this.pressed("heal"),
        special: this.pressed("special"),
      },
    };
    this.lookX = 0;
    this.lookY = 0;
    this.taps.clear();
    return frame;
  }

  private contactWith(role: TouchRole): Contact | undefined {
    return [...this.contacts.values()].find((contact) => contact.role === role);
  }
}

/** Pulls the stick center behind a finger that goes past the follow distance. */
function follow(contact: Contact): void {
  const limit = tuning.touch.stick.radius * tuning.touch.stick.followRatio;
  const dx = contact.x - contact.originX;
  const dy = contact.y - contact.originY;
  const distance = Math.hypot(dx, dy);
  if (distance <= limit) return;
  const scale = (distance - limit) / distance;
  contact.originX += dx * scale;
  contact.originY += dy * scale;
}
