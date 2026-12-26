// The first-person stance of each weapon (look.json, firstPerson.stances) and the place of the weapon in the view.
// No browser imports: tools/grip/ uses this module in Node.
import { Euler, Quaternion, Vector3 } from "three";
import { getWeapon } from "@kit/sim";
import look from "@game/data/view/look.json" with { type: "json" };
import tuning from "../data/animation.json" with { type: "json" };
import type { WristLimits } from "./armIk.ts";
import { DEFAULT_LEFT_TURN } from "./firstPersonArms.ts";
import type { FingerTurn, Stance } from "./firstPersonArms.ts";
import { weaponToSocket } from "./weaponSocket.ts";

/** The weapon group in camera space, without kick, walk and reload. The right-hand grip is GRIP from it. */
export const HOME = new Vector3(...(look.firstPerson.weaponPosition as [number, number, number]));
/** The right-hand grip, relative to HOME. A weapon model has its origin there. */
export const GRIP = new Vector3(0, -0.07, 0.08);
/** Long weapons sit further away from the camera, so they do not fill the view. */
const offsets: Record<string, number[] | undefined> = look.weaponViewOffsets;

/** The view offset of a weapon model, in camera space. The arms move with it. */
export function viewOffset(weapon: string): Vector3 {
  return new Vector3().fromArray(offsets[weapon] ?? [0, 0, 0]);
}

/**
 * The turn of a weapon in the view (`weaponViewTurns` in look.json), around the right-hand grip: nose up, nose to the left
 * and lean to the left, in degrees. The hand turns with it. It shows the side and the muzzle of a short thick weapon.
 */
export function viewTurn(weapon: string): Euler {
  const [up, left, lean] = (look as unknown as { readonly weaponViewTurns?: Readonly<Record<string, readonly [number, number, number] | undefined>> }).weaponViewTurns?.[weapon] ?? [0, 0, 0];
  return new Euler(...([up, left, lean].map((degrees) => (degrees * Math.PI) / 180) as [number, number, number]), "YXZ");
}

/**
 * How the arms hold each weapon. A weapon without an entry has no body turn. The number of hands is `hands` in the weapon data.
 * Positions are in socket space (x right, y forward, z up), relative to the weapon origin. Rotations are [x, y, z, w].
 */
export interface StanceData {
  bodyTurnDegrees?: number;
  /**
   * Degrees that the wrists of this hold may pass the wrist limits, more than the 1 degree of each weapon. Only the
   * browser test reads it. Use it only for a hold that somebody approved by eye.
   */
  wristSlackDegrees?: number;
  /** Moves the body in camera space, in meters. See `Stance.bodyShift`. */
  bodyShift?: readonly number[];
  /** Moves only the left shoulder in camera space, in meters, after `bodyShift`. See `Stance.leftShoulderShift`. */
  leftShoulderShift?: readonly number[];
  /**
   * Wrist limits of the left hand for this hold, in degrees, over `gun.wristLimits` (animation.json). Use a natural
   * human range (flexion and extension up to 60 to 70, toward the thumb 20, toward the little finger 30) when the left
   * forearm must stand off the gun. See `Stance.leftWristLimits`.
   */
  leftWristLimits?: Partial<WristLimits>;
  triggerFinger?: readonly FingerTurn[];
  /** Finger turns of both hands, after `triggerFinger`. See `Stance.fingers`. */
  fingers?: readonly FingerTurn[];
  /** Moves the weapon in the hand. */
  gripShift?: readonly number[];
  /** Turns the weapon nose up in the hand, so the hand follows a slanted grip. */
  gripPitchDegrees?: number;
  /** The left-hand wrist point and turn. Without it, the wrist goes on the `grip_l` point with the default turn. */
  leftHand?: { position: readonly number[]; rotation: readonly number[] };
}

/** The stance data of a weapon in look.json. */
export function stanceData(weapon: string): StanceData | undefined {
  return (look.firstPerson.stances as Record<string, StanceData | undefined>)[weapon];
}

/** The stance of a weapon from its data. "" is the stance before the first weapon is known. */
export function stanceFrom(weapon: string, data: StanceData | undefined): Stance {
  return heldStance(weapon !== "" && getWeapon(weapon).hands === 2, data);
}

/** The stance of a held model that is not a sim weapon (the press camera of the mission photo). */
export function heldStance(bothHands: boolean, data: StanceData | undefined): Stance {
  return {
    bothHands,
    bodyTurn: ((data?.bodyTurnDegrees ?? 0) * Math.PI) / 180,
    bodyShift: new Vector3(...((data?.bodyShift ?? [0, 0, 0]) as [number, number, number])),
    leftWristLimits: { ...(tuning.gun.wristLimits as WristLimits), ...data?.leftWristLimits },
    leftShoulderShift: new Vector3(...((data?.leftShoulderShift ?? [0, 0, 0]) as [number, number, number])),
    triggerFinger: data?.triggerFinger ?? look.firstPerson.triggerFinger,
    fingers: data?.fingers ?? [],
    modelToSocket: weaponToSocket(data?.gripShift, data?.gripPitchDegrees),
    leftTurn: data?.leftHand
      ? new Quaternion(...(data.leftHand.rotation as [number, number, number, number])).normalize()
      : DEFAULT_LEFT_TURN,
  };
}

/** The left-hand wrist point of a stance in weapon model space, or `undefined` if the stance does not give one. */
export function stanceLeftGrip(data: StanceData | undefined): Vector3 | undefined {
  const point = data?.leftHand?.position;
  if (!point) return undefined;
  const [x, y, z] = point as [number, number, number];
  return new Vector3(x, z, -y);
}
