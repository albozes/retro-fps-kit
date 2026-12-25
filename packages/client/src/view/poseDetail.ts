// Which guards get a pose in a frame. The arm search costs about 0.8 ms for each guard on an M4 Mac: with the 46 guards
// with 46 enemies it took 37 of 46 ms of a frame, most of it for guards that no player could see (2026-12-23).
import data from "../data/poseDetail.json" with { type: "json" };

/**
 * `hidden`: the guard is out of the picture or too far away, and does not draw.
 * A number n: the guard draws and gets a new pose in each n-th frame.
 */
export type PoseDetail = "hidden" | number;

/** The detail for a guard at `distance` meters from the camera. `inPicture`: a ball around him touches the picture. */
export function poseDetail(distance: number, inPicture: boolean): PoseDetail {
  if (distance <= data.nearMeters) return 1;
  if (!inPicture || distance > data.drawMeters) return "hidden";
  let every = 1;
  for (const step of data.steps) if (distance >= step.fromMeters) every = step.every;
  return every;
}

/** True when a guard with this detail gets a pose in this frame. The id spreads the guards over the frames. */
export function poseDue(every: number, frame: number, id: number): boolean {
  return (frame + id) % every === 0;
}

/** The radius of the ball for `inPicture`, in meters. */
export const PICTURE_MARGIN = data.marginMeters;
