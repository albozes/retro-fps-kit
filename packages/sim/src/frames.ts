import type { Vec3 } from "./math.ts";

/** The place and turn of a thing that moves (a wagon, a lift). `yaw` is like the yaw of a player: 0 looks along -z. */
export interface Pose {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
}

/** A point of the frame of a moving thing in the level. */
export function toWorld(pose: Pose, local: Vec3): Vec3 {
  const cos = Math.cos(pose.yaw);
  const sin = Math.sin(pose.yaw);
  return [pose.x + local[0] * cos + local[2] * sin, pose.y + local[1], pose.z - local[0] * sin + local[2] * cos];
}

/** A point of the level in the frame of a moving thing. */
export function toLocal(pose: Pose, world: Vec3): Vec3 {
  const cos = Math.cos(pose.yaw);
  const sin = Math.sin(pose.yaw);
  const dx = world[0] - pose.x;
  const dz = world[2] - pose.z;
  return [dx * cos - dz * sin, world[1] - pose.y, dx * sin + dz * cos];
}
