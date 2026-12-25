import { raycastLevel } from "@kit/sim";
import type { Level, Vec3 } from "@kit/sim";
import tuning from "../data/acoustics.json" with { type: "json" };

export type ReverbName = keyof typeof tuning.reverbs;
export const REVERBS = Object.keys(tuning.reverbs) as ReverbName[];

/** What the rays found around the listener. */
export interface RoomProbe {
  /** 0 to 1: the share of the rays up and up at an angle that hit a roof. */
  readonly roof: number;
  /** 0 to 1: the share of the level rays that hit a wall. */
  readonly walls: number;
  /** The mean distance of all hits in meters. 0 when no ray hit. */
  readonly meters: number;
}

/** The send level of each reverb. */
export type RoomMix = Readonly<Record<ReverbName, number>>;

function ray(azimuth: number, elevation: number): Vec3 {
  return [Math.cos(elevation) * Math.sin(azimuth), Math.sin(elevation), Math.cos(elevation) * Math.cos(azimuth)];
}

/** Casts rays from the listener into the level boxes. */
export function probeRoom(level: Level, ear: Vec3): RoomProbe {
  const { rangeMeters, sideRays, upRays, upElevationDegrees } = tuning.probe;
  const up = [ray(0, Math.PI / 2)];
  for (let i = 0; i < upRays; i += 1) up.push(ray((i / upRays) * Math.PI * 2, (upElevationDegrees * Math.PI) / 180));
  const side: Vec3[] = [];
  for (let i = 0; i < sideRays; i += 1) side.push(ray(((i + 0.5) / sideRays) * Math.PI * 2, 0));
  const hits = (rays: Vec3[]) => rays.map((direction) => raycastLevel(level, ear, direction, rangeMeters));
  const upHits = hits(up);
  const sideHits = hits(side);
  const found = [...upHits, ...sideHits].filter((meters): meters is number => meters !== undefined);
  return {
    roof: upHits.filter((meters) => meters !== undefined).length / up.length,
    walls: sideHits.filter((meters) => meters !== undefined).length / side.length,
    meters: found.length === 0 ? 0 : found.reduce((sum, meters) => sum + meters, 0) / found.length,
  };
}

function ramp(value: number, [from, to]: readonly number[]): number {
  return Math.min(1, Math.max(0, (value - from!) / (to! - from!)));
}

/**
 * Under a roof the room or the hall reverb plays, by the size. Under the open sky a faint outdoor echo plays.
 * It gets stronger between walls, as in a courtyard.
 */
export function roomMix(probe: RoomProbe): RoomMix {
  const indoor = ramp(probe.roof, tuning.indoorFromRoofShare);
  const hall = ramp(probe.meters, tuning.hallFromMeters);
  const { sends } = tuning;
  return {
    outdoor: (1 - indoor) * (sends.outdoor + sends.courtyard * probe.walls),
    room: indoor * (1 - hall) * sends.room,
    hall: indoor * hall * sends.hall,
  };
}

/**
 * Makes a stereo impulse response: noise that decays by 60 dB in `seconds` and gets darker over time.
 * A `density` below 1 keeps only some samples, so the tail is a scatter of separate echoes.
 */
export function impulseResponse(
  name: ReverbName,
  rate: number,
  random: () => number,
): [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] {
  const { seconds, preDelayMs, dampingHz, density } = tuning.reverbs[name];
  const delay = Math.round((preDelayMs / 1000) * rate);
  const length = delay + Math.round(seconds * rate);
  const channels: [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] = [new Float32Array(length), new Float32Array(length)];
  for (const channel of channels) {
    let low = 0;
    for (let i = delay; i < length; i += 1) {
      const t = (i - delay) / rate;
      // The high notes die first: the lowpass closes from 12 kHz to the damping frequency.
      const cutoff = dampingHz + (12_000 - dampingHz) * Math.exp((-4 * t) / seconds);
      const keep = 1 - Math.exp((-2 * Math.PI * cutoff) / rate);
      const noise = random() < density ? (random() * 2 - 1) / Math.sqrt(density) : 0;
      low += keep * (noise - low);
      channel[i] = low * 10 ** ((-3 * t) / seconds);
    }
  }
  return channels;
}
