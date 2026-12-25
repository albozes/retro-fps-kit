/** The tuning of the cast lineup (see `game/data/view/cast.json`). */
export interface LineupTuning {
  /** Meters between two neighbors, from side to side. */
  readonly spacing: number;
  /** Meters that each step from the chosen character goes back. */
  readonly depthPerStep: number;
  /** Radians that each step turns a character toward the middle. */
  readonly turnPerStep: number;
  /** The turn of the chosen character, in radians. Pi faces the camera. */
  readonly frontYaw: number;
}

export interface LineupPlace {
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
}

/** Steps between a character and the chosen one, around the ring: negative on the left, positive on the right. */
function stepsFrom(index: number, chosen: number, count: number): number {
  const step = (((index - chosen) % count) + count) % count;
  return step > count / 2 ? step - count : step;
}

/** The characters at most `reach` steps from the chosen one, the nearest first. The others are out of the picture. */
export function inReach(chosen: number, count: number, reach: number): number[] {
  const distance = (index: number) => Math.abs(stepsFrom(index, chosen, count));
  return Array.from({ length: count }, (_, index) => index)
    .filter((index) => distance(index) <= reach)
    .sort((a, b) => distance(a) - distance(b));
}

/**
 * The place of one character in the lineup: the chosen character stands in front and in the middle.
 * The others stand on both sides, each step further back, in a ring (the last one stands left of the first).
 */
export function lineupPlace(index: number, chosen: number, count: number, tuning: LineupTuning): LineupPlace {
  const step = stepsFrom(index, chosen, count);
  // With an even count, the character opposite the chosen one stands on the right.
  const side = Math.sign(step);
  const steps = Math.abs(step);
  return {
    x: step * tuning.spacing,
    z: -steps * tuning.depthPerStep,
    yaw: tuning.frontYaw + side * Math.min(steps, 1) * tuning.turnPerStep,
  };
}
