import { Matrix4 } from "three";
import tuning from "../data/animation.json" with { type: "json" };

const [offsetX, offsetY, offsetZ] = tuning.gun.socketOffset as [number, number, number];

/**
 * Weapon model space (-z forward, y up) to socket space (y forward, z up). The weapon origin is at
 * `gun.socketOffset` plus `shift` in socket space (see `CharacterView.held`). Then the weapon turns `pitchDegrees`
 * nose up around its origin, relative to the hand. The weapon stays level in the view, so the hand tilts.
 * The grip solver (tools/grip/solve.ts) uses the same math.
 * No browser imports here: the grip solver runs this file in Node.
 */
export function weaponToSocket(shift: readonly number[] = [0, 0, 0], pitchDegrees = 0): Matrix4 {
  const [x, y, z] = shift as [number, number, number];
  return new Matrix4()
    .makeRotationX(-Math.PI / 2 - (pitchDegrees * Math.PI) / 180)
    .multiply(new Matrix4().makeTranslation(-offsetX - x, -offsetY - y, -offsetZ - z));
}
