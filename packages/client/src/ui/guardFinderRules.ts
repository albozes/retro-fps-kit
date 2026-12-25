// Pure rules of the mini-map and the guard marks. No DOM, so node tests can import it.
import type { CleanupState } from "@kit/sim";
import mission from "@game/data/view/mission.json" with { type: "json" };

interface Place {
  readonly x: number;
  readonly z: number;
}

/**
 * The place of a point on the map, from -1 to 1 on each axis: x to the right, y down, the own player in the middle,
 * the view direction up. A point outside `radiusMeters` goes to the border, so it still gives the direction.
 * Yaw follows `directionFrom`: forward is (-sin yaw, -cos yaw).
 */
export function mapPlace(own: Place, yaw: number, point: Place, radiusMeters: number): { x: number; y: number; outside: boolean } {
  const dx = (point.x - own.x) / radiusMeters;
  const dz = (point.z - own.z) / radiusMeters;
  const x = dx * Math.cos(yaw) - dz * Math.sin(yaw);
  const y = dx * Math.sin(yaw) + dz * Math.cos(yaw);
  const size = Math.max(Math.abs(x), Math.abs(y));
  return size > 1 ? { x: x / size, y: y / size, outside: true } : { x, y, outside: false };
}

export function guardCount(left: number): string {
  if (left === 0) return mission.guards.none;
  return left === 1 ? mission.guards.one : mission.guards.many.replace("{n}", String(left));
}

/** Gives the messages of the clean-up phase: few guards left, each new hunter, all guards down. */
export function createCleanupWatch(): (cleanup: CleanupState | undefined, left: number) => string | undefined {
  let started = false;
  let cleared = false;
  let hunting = 0;
  return (cleanup, left) => {
    const [wasStarted, wasCleared, before] = [started, cleared, hunting];
    started = cleanup !== undefined;
    cleared = started && left === 0;
    hunting = cleanup?.hunting ?? 0;
    if (!started) return undefined;
    if (cleared) return wasCleared ? undefined : mission.guards.cleared;
    if (hunting > before) return left === 1 ? mission.guards.huntOne : mission.guards.hunt;
    return wasStarted ? undefined : guardCount(left);
  };
}
