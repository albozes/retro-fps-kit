// The left hand of a headset holds the front of a two-hand weapon, and the weapon then points along both hands.
// Pure math, without a browser. All places are in the room of the player.
import { Quaternion, Vector3 } from "three";
import type { Place } from "./rig.ts";

export interface TwoHandsRules {
  /** The left hand takes the front from this near, in meters. */
  readonly grabMeters: number;
  /** It loses the front when it is this far away, in meters. */
  readonly loseMeters: number;
  /** The weapon turns into the line of both hands in this time. Without it, the weapon jumps when the hand takes it. */
  readonly settleSeconds: number;
  /** A shorter press at the front is a press of the button, not a hold. */
  readonly tapSeconds: number;
}

/** The weapon cannot follow a left hand that is behind the right one. */
const MOST_TURN = Math.PI / 2;

export class TwoHands {
  private readonly rules: TwoHandsRules;
  private wasDown = false;
  /** The press began at the front of the weapon. It belongs to the hold until the button goes up, also when the hand lost the weapon. */
  private press: { readonly since: number; readonly from: Vector3 } | undefined;
  /** The turn of the weapon while both hands hold it. */
  turn: Quaternion | undefined;

  constructor(rules: TwoHandsRules) {
    this.rules = rules;
  }

  /** The button does nothing else now. */
  get owns(): boolean {
    return this.press !== undefined;
  }

  /**
   * `front`: where the left palm belongs, from the right palm, in the space of the weapon. Undefined: a weapon for one hand.
   * `now`: in seconds. Gives true after a short press at the front: then the button does its own action.
   */
  update(down: boolean, right: Place | undefined, left: Place | undefined, front: Vector3 | undefined, now: number): boolean {
    const fresh = down && !this.wasDown;
    this.wasDown = down;
    if (!down) {
      const tapped = this.press !== undefined && now - this.press.since < this.rules.tapSeconds;
      this.press = this.turn = undefined;
      return tapped;
    }
    if (!right || !left || !front) {
      this.turn = undefined;
      return false;
    }
    const way = left.position.clone().sub(right.position);
    if (fresh) {
      const from = way.clone().applyQuaternion(right.turn.clone().invert());
      if (from.distanceTo(front) > this.rules.grabMeters) return false;
      this.press = { since: now, from };
    } else if (!this.turn) return false;
    const share = Math.min(1, (now - this.press!.since) / this.rules.settleSeconds);
    const held = this.press!.from.clone().lerp(front, share).applyQuaternion(right.turn).normalize();
    // The shortest turn: the lean of the weapon to the side stays with the right hand.
    const turn = new Quaternion().setFromUnitVectors(held, way.clone().normalize()).multiply(right.turn);
    const lost = held.angleTo(way) > MOST_TURN || front.clone().applyQuaternion(turn).distanceTo(way) > this.rules.loseMeters;
    this.turn = lost ? undefined : turn;
    return false;
  }
}
