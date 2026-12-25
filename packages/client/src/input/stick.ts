import tuning from "../data/input.json" with { type: "json" };

export interface Stick {
  readonly x: number;
  readonly y: number;
}

/** Removes the dead zone of a stick. The result starts at zero and has a maximum length of 1. */
export function cleanStick(x: number, y: number, curve = 1): Stick {
  const { innerDeadZone, outerDeadZone } = tuning.controller;
  const length = Math.hypot(x, y);
  if (length <= innerDeadZone) return { x: 0, y: 0 };
  const strength = Math.min(1, (length - innerDeadZone) / (1 - innerDeadZone - outerDeadZone)) ** curve;
  return { x: (x / length) * strength, y: (y / length) * strength };
}
