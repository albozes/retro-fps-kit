// The melee strike in the first person. The fist, the weapon and the forearm move as one piece around the elbow, and the
// shoulder goes along, so the wrist stays straight. A strike has four parts: back, forward to the contact, through, and
// home. The rules decide when the strike lands (`strikeSeconds` in weapons.json), and the contact pose is at that moment.
import { Euler, Matrix4, Quaternion, Vector3 } from "three";
import { getWeapon, isEmptyHands, meleeTuning } from "@kit/sim";
import tuning from "../data/animation.json" with { type: "json" };

/** One pose: the way of the elbow in meters (right, up, back), the turn about it and the turn of the camera in degrees (nose up, left, lean left). */
interface Pose {
  readonly move: readonly number[];
  readonly turn: readonly number[];
  readonly view: readonly number[];
}

export interface Swing {
  /** The place and turn of the fist and the weapon, in the space of the camera. */
  readonly matrix: Matrix4;
  /** The way of the shoulder. */
  readonly body: Vector3;
  /** The turn of the camera in degrees: nose up, left, lean left. The aim does not change. */
  readonly view: readonly [number, number, number];
}

const values = tuning.meleeSwing;
const styles = values.styles as Readonly<Record<string, { readonly back: Pose; readonly contact: Pose; readonly through: Pose }>>;
const HOME: Pose = { move: [0, 0, 0], turn: [0, 0, 0], view: [0, 0, 0] };
const PIVOT = new Vector3(...(values.elbow as [number, number, number]));
const contactSeconds = meleeTuning.strikeSeconds ?? values.contactSeconds;
const swingSeconds = contactSeconds + values.throughSeconds + values.homeSeconds;

/** A gun strikes across, a tool comes down from above, and an empty hand punches. */
const styleOf = (weapon: string) => styles[isEmptyHands(weapon) ? "punch" : getWeapon(weapon).kind === "tool" ? "smash" : "strike"]!;

const vector = (list: readonly number[]) => new Vector3(...(list as [number, number, number]));
const quaternion = ([x, y, z]: readonly number[]) => new Quaternion().setFromEuler(new Euler((x! * Math.PI) / 180, (y! * Math.PI) / 180, (z! * Math.PI) / 180, "YXZ"));

/** The strike at a time, or undefined after its end. */
export function swingAt(weapon: string, seconds: number): Swing | undefined {
  if (seconds < 0 || seconds >= swingSeconds) return undefined;
  const { back, contact, through } = styleOf(weapon);
  const backSeconds = contactSeconds * values.backShare;
  const throughEnd = contactSeconds + values.throughSeconds;
  const [from, to, part] =
    seconds < backSeconds
      ? [HOME, back, 1 - (1 - seconds / backSeconds) ** 2]
      : seconds < contactSeconds
        ? [back, contact, ((seconds - backSeconds) / (contactSeconds - backSeconds)) ** 1.6]
        : seconds < throughEnd
          ? [contact, through, 1 - (1 - (seconds - contactSeconds) / values.throughSeconds) ** 2]
          : [through, HOME, ((t) => t * t * (3 - 2 * t))((seconds - throughEnd) / values.homeSeconds)];
  const move = vector(from.move).lerp(vector(to.move), part);
  const turn = quaternion(from.turn).slerp(quaternion(to.turn), part);
  const matrix = new Matrix4()
    .makeTranslation(PIVOT.x + move.x, PIVOT.y + move.y, PIVOT.z + move.z)
    .multiply(new Matrix4().makeRotationFromQuaternion(turn))
    .multiply(new Matrix4().makeTranslation(-PIVOT.x, -PIVOT.y, -PIVOT.z));
  const view = [0, 1, 2].map((i) => from.view[i]! + (to.view[i]! - from.view[i]!) * part) as [number, number, number];
  return { matrix, body: move.multiplyScalar(values.bodyShare), view };
}

/** The running strike of the own player. */
export class MeleeSwing {
  private seconds = Infinity;
  /** The time that the weapon still stands on the target after a hit. */
  private stop = 0;
  private shake = 0;
  /** Debug: the strike stands at this time. */
  held: number | undefined;

  start(): void {
    this.seconds = 0;
    this.stop = 0;
  }

  /** The strike lands on a body: the weapon stops there for a moment, and the camera shakes. */
  land(): void {
    if (this.seconds >= swingSeconds) return;
    this.seconds = contactSeconds;
    this.stop = values.stopSeconds;
    this.shake = 1;
  }

  update(weapon: string, seconds: number): Swing | undefined {
    if (this.held !== undefined) return swingAt(weapon, this.held);
    this.shake = Math.max(0, this.shake - seconds / values.shakeSeconds);
    const wait = Math.min(this.stop, seconds);
    this.stop -= wait;
    const swing = swingAt(weapon, this.seconds);
    this.seconds += seconds - wait;
    if (!swing || this.shake === 0) return swing;
    const [pitch, yaw, roll] = swing.view;
    const shake = this.shake ** 2 * values.shakeDegrees;
    return { ...swing, view: [pitch - shake * Math.cos(this.shake * 14), yaw, roll + shake * Math.sin(this.shake * 17)] };
  }
}
