// Measures how much a loop seam stands out. Used by tools/music/seams.ts and by the loop search tests.
//
// Two numbers for a stream that contains a seam:
// 1. Novelty percentile: the change of harmony and timbre across the seam (2 s before against 2 s after),
//    as a percentile of the same change at all other places of the stream. Normal music changes reach 100.
// 2. Beat slip: the beat phase after the seam minus the beat phase before it, in milliseconds.
//    The noise floor is the same value at 12 places without a seam.

import { BANDS, analyze } from "../../packages/client/src/audio/loopPoints.ts";
import type { Features, LoopSettings } from "../../packages/client/src/audio/loopPoints.ts";

export interface SeamReport {
  /** 0 to 100. The share of other places with a smaller change. */
  readonly noveltyPercentile: number;
  /** Beat phase change across the seam, in ms. */
  readonly beatSlipMs: number;
  /** Median beat phase change at places without a seam, in ms. */
  readonly beatNoiseMs: number;
  /** Beat period of the stream, in ms. */
  readonly beatMs: number;
}

const NOVELTY_SECONDS = 2;
const BEAT_WINDOW_SECONDS = 8;
const NOISE_PLACES = 12;

function novelty(features: Features, block: number, half: number, settings: LoopSettings): number {
  let sum = 0;
  const width = 12 + BANDS;
  for (let d = 0; d < width; d += 1) {
    let before = 0;
    let after = 0;
    for (let k = 1; k <= half; k += 1) {
      before += value(features, block - k, d);
      after += value(features, block + k - 1, d);
    }
    const weight = d < 12 ? settings.chromaWeight : settings.bandWeight / BANDS;
    sum += weight * ((before - after) / half) ** 2;
  }
  return sum;
}

function value(features: Features, block: number, dimension: number): number {
  return dimension < 12 ? features.chroma[block * 12 + dimension]! : features.bands[block * BANDS + dimension - 12]!;
}

/** Beat period in frames, from the autocorrelation of the onset curve (60 to 180 beats per minute). */
function beatPeriod(onset: Float64Array, frameSeconds: number): number {
  const mean = onset.reduce((sum, x) => sum + x, 0) / onset.length;
  const centered = onset.map((x) => x - mean);
  const lowest = Math.floor(1 / 3 / frameSeconds);
  const highest = Math.ceil(1 / frameSeconds);
  const scores: number[] = [];
  for (let lag = lowest; lag <= highest + 1; lag += 1) {
    let sum = 0;
    for (let i = 0; i + lag < centered.length; i += 1) sum += centered[i]! * centered[i + lag]!;
    scores.push(sum);
  }
  let best = 1;
  for (let i = 1; i < scores.length - 1; i += 1) if (scores[i]! > scores[best]!) best = i;
  // Parabolic interpolation for a period between two frames.
  const [l, c, r] = [scores[best - 1]!, scores[best]!, scores[best + 1]!];
  const offset = (l - r) / (2 * (l - 2 * c + r) || 1);
  return lowest + best + offset;
}

/** Beat phase in frames (0 to period) of the onset curve in [from, to). */
function beatPhase(onset: Float64Array, from: number, to: number, period: number): number {
  const steps = 64;
  let bestPhase = 0;
  let bestScore = -Infinity;
  for (let s = 0; s < steps; s += 1) {
    const phase = (s / steps) * period;
    let score = 0;
    const first = Math.ceil((from - phase) / period);
    for (let k = first; phase + k * period < to; k += 1) {
      const position = phase + k * period;
      const i = Math.floor(position);
      const t = position - i;
      score += (1 - t) * (onset[i] ?? 0) + t * (onset[i + 1] ?? 0);
    }
    if (score > bestScore) {
      bestScore = score;
      bestPhase = phase;
    }
  }
  return bestPhase;
}

function phaseDifference(a: number, b: number, period: number): number {
  let d = (b - a) % period;
  if (d > period / 2) d -= period;
  if (d < -period / 2) d += period;
  return d;
}

/** Measures the seam at sample `seam` of the mono stream `stream`. */
export function measureSeam(stream: Float32Array, sampleRate: number, seam: number, settings: LoopSettings): SeamReport {
  const features = analyze(stream, sampleRate, settings);
  const frameSeconds = (settings.hop * features.decimation) / sampleRate;
  const blockSeconds = frameSeconds * settings.blockFrames;
  const half = Math.round(NOVELTY_SECONDS / blockSeconds);
  const seamBlock = Math.round(seam / sampleRate / blockSeconds);
  const seamValue = novelty(features, seamBlock, half, settings);
  let smaller = 0;
  let count = 0;
  for (let block = half; block + half <= features.blocks; block += 1) {
    if (Math.abs(block - seamBlock) <= half) continue;
    count += 1;
    if (novelty(features, block, half, settings) < seamValue) smaller += 1;
  }

  const period = beatPeriod(features.onset, frameSeconds);
  const window = Math.round(BEAT_WINDOW_SECONDS / frameSeconds);
  const slip = (center: number) =>
    phaseDifference(
      beatPhase(features.onset, center - window, center, period),
      beatPhase(features.onset, center, center + window, period),
      period,
    );
  const seamFrame = Math.round(seam / sampleRate / frameSeconds);
  const noise: number[] = [];
  for (let i = 1; i <= NOISE_PLACES; i += 1) {
    const center = window + Math.round((i / (NOISE_PLACES + 1)) * (features.frames - 2 * window));
    if (Math.abs(center - seamFrame) > window) noise.push(Math.abs(slip(center)));
  }
  noise.sort((x, y) => x - y);
  const ms = frameSeconds * 1000;
  return {
    noveltyPercentile: (100 * smaller) / count,
    beatSlipMs: slip(seamFrame) * ms,
    beatNoiseMs: (noise[Math.floor(noise.length / 2)] ?? 0) * ms,
    beatMs: period * ms,
  };
}
