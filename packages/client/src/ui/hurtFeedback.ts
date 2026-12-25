// Pure rules of the hit feedback. No DOM and no Vite features, so node tests and browser tests can import it.
import feedback from "@game/data/view/feedback.json" with { type: "json" };

/**
 * The screen angle from the own view to a shooter, in radians: 0 is ahead, positive is clockwise (to the right),
 * as CSS `rotate` reads it. Yaw follows `directionFrom`: forward is (-sin yaw, -cos yaw), and a larger yaw turns left.
 */
export function hurtBearing(own: Place, yaw: number, shooter: Place): number {
  const toShooter = Math.atan2(-(shooter.x - own.x), -(shooter.z - own.z));
  const left = toShooter - yaw;
  return -Math.atan2(Math.sin(left), Math.cos(left));
}

type Place = { readonly x: number; readonly z: number };

/** The opacity of the red edge for the part of health left (0 to 1). It starts below `woundedEdge.from`. */
export function woundedEdge(part: number): number {
  const { from, strength } = feedback.woundedEdge;
  return strength * Math.min(1, Math.max(0, (from - part) / from));
}
