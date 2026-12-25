import { Vector3 } from "three";

/** A fixed view for review screenshots of levels. */
export interface ReviewCamera {
  readonly eye: Vector3;
  /** Radians. 0 looks along -z, as the player yaw. */
  readonly yaw: number;
  readonly pitch: number;
}

/** Reads the debug launch flag `camera=x,y,z,yaw,pitch` (meters and degrees). A bad value throws a clear message. */
export function parseReviewCamera(text: string | null): ReviewCamera | undefined {
  if (text === null) return undefined;
  const values = text.split(",").map(Number);
  if (values.length !== 5 || values.some((value) => !Number.isFinite(value))) {
    throw new Error(`The flag "camera=${text}" needs five numbers: x,y,z,yaw,pitch (meters and degrees).`);
  }
  const [x, y, z, yaw, pitch] = values as [number, number, number, number, number];
  return { eye: new Vector3(x, y, z), yaw: (yaw * Math.PI) / 180, pitch: (pitch * Math.PI) / 180 };
}
