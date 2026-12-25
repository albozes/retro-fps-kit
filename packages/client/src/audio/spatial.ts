// The direction of a world sound for the listener. No audio code, so a unit test can run it.
import spatial from "../data/spatial.json" with { type: "json" };
import { hurtBearing } from "../ui/hurtFeedback.ts";

export interface Place {
  readonly x: number;
  readonly z: number;
}

/** The ears: the place and the view direction of the own player. */
export interface Listener extends Place {
  readonly yaw: number;
}

export interface Direction {
  /** -1 is the left ear, 1 is the right ear. */
  readonly pan: number;
  /** The low-pass frequency. A sound behind the listener is duller. */
  readonly lowpassHz: number;
}

export function directionOf(listener: Listener, source: Place): Direction {
  const bearing = hurtBearing(listener, listener.yaw, source);
  const near = Math.min(1, Math.hypot(source.x - listener.x, source.z - listener.z) / spatial.nearMeters);
  const behind = Math.max(0, -Math.cos(bearing)) * near;
  return {
    pan: Math.sin(bearing) * spatial.panWidth * near,
    // Equal steps of the pitch sound even, so the frequency falls by a ratio.
    lowpassHz: spatial.frontHz * (spatial.behindHz / spatial.frontHz) ** behind,
  };
}
