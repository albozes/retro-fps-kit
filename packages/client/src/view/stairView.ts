import feedback from "@game/data/view/feedback.json" with { type: "json" };

const { smoothSeconds, airSettleSeconds, snapMeters } = feedback.stairView;

/**
 * Smooths the height of the first-person camera on stairs. The simulation lifts the feet one full step in one tick,
 * so without this filter the view jumps at each step.
 *
 * On the ground, a critically damped spring follows the feet: a flight of stairs becomes an even slope.
 * In the air, the filter follows the feet directly, so a jump starts without a delay. A difference above
 * `snapMeters` (a spawn, a large correction) moves the camera at once.
 */
export interface StairView {
  /** Gives the camera height of the feet for this frame. */
  update(feetY: number, onGround: boolean, seconds: number): number;
}

export function createStairView(): StairView {
  let feet: number | undefined;
  /** The camera height minus the feet height. */
  let offset = 0;
  let speed = 0;
  return {
    update(feetY, onGround, seconds) {
      const height = feet === undefined ? feetY : feet + offset;
      feet = feetY;
      if (Math.abs(height - feetY) > snapMeters) {
        offset = 0;
        speed = 0;
      } else if (!onGround) {
        // Keep only the old stair offset, and let it fade. The jump itself shows at once.
        offset *= Math.exp(-seconds / airSettleSeconds);
        speed = 0;
      } else {
        // The critically damped spring of Game Programming Gems 4, chapter 1.10.
        const omega = 2 / smoothSeconds;
        const x = omega * seconds;
        const decay = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
        const pull = (speed + omega * (height - feetY)) * seconds;
        speed = (speed - omega * pull) * decay;
        offset = (height - feetY + pull) * decay;
      }
      return feetY + offset;
    },
  };
}
