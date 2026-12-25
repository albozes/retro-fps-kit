import { Fft } from "./fft.ts";

/**
 * Finds a loop in a music track that has no loop of its own.
 *
 * The player hears the intro once, then the part from `start` to `end` again and again.
 * The search finds two points where the music sounds the same, in three steps:
 *
 * 1. Coarse: harmony (chroma) and timbre (band energy) in blocks of about 0.17 s.
 *    The search compares the music around each pair of blocks over a window of some seconds.
 * 2. Rhythm: for each loop length, the onset curves (spectral flux) line up the beats to about 21 ms.
 * 3. Fine: onset curves with a step of about 1 ms align the beats of the chosen pair.
 * 4. Sample: the waveform correlation aligns the phase of the low notes to one sample.
 *
 * `applyLoop` then blends the audio before `start` into the audio before `end`.
 * At the jump from `end` to `start`, the audio continues without a seam.
 */

/** The tuning values. They come from `game/data/view/music.json`. */
export interface LoopSettings {
  /** Sample rate for the analysis, in Hz. The track is decimated to about this rate. */
  readonly analysisRate: number;
  /** FFT length in samples at the analysis rate. Power of two. */
  readonly fftSize: number;
  /** Step between two FFT frames, in samples at the analysis rate. */
  readonly hop: number;
  /** Frames in one block of the coarse search. */
  readonly blockFrames: number;
  /** The music before and after each point that must match, in seconds on each side. */
  readonly matchSeconds: number;
  /** Shortest loop in seconds. */
  readonly minLoopSeconds: number;
  /** Shortest loop as a share of the track length. */
  readonly minLoopShare: number;
  /** A longer loop wins when its cost is at most this share above the best cost. */
  readonly lengthTolerance: number;
  /** A point more than this many decibels below the median loudness cannot be a loop point (fade-in, fade-out). */
  readonly quietDecibels: number;
  /** Weight of the harmony difference in the cost. */
  readonly chromaWeight: number;
  /** Weight of the timbre difference in the cost. */
  readonly bandWeight: number;
  /** FFT length of the fine onset curve, in samples at the analysis rate. Power of two. */
  readonly fineFftSize: number;
  /** Step of the fine onset curve, in samples at the analysis rate. */
  readonly fineHop: number;
  /** Half the waveform window for the sample alignment, in seconds. */
  readonly sampleMatchSeconds: number;
  /** Length of the blend before the loop end, in seconds. */
  readonly crossfadeSeconds: number;
}

/** Loop points in samples of the original track. */
export interface LoopPoints {
  /** First sample of the loop. The jump goes to this sample. */
  readonly start: number;
  /** The sample after the last sample of the loop. The track is cut here. */
  readonly end: number;
  /** Length of the blend before `end`, in samples. */
  readonly crossfade: number;
  /** Mean feature distance of the match. 0 is a perfect match. */
  readonly cost: number;
  /** Onset correlation of the two windows, -1 to 1. 1 is the same rhythm. */
  readonly rhythm: number;
  /** Waveform correlation over the blend, -1 to 1. */
  readonly correlation: number;
}

const CHROMA_LOW_HZ = 55;
const CHROMA_HIGH_HZ = 2000;
export const BANDS = 12;
const BAND_LOW_HZ = 50;
const BAND_HIGH_HZ = 6000;
const EPSILON = 1e-10;

/** The mean of all channels. */
export function mixToMono(channels: readonly Float32Array[]): Float32Array {
  const first = channels[0];
  if (!first) throw new Error("The track has no audio channels.");
  if (channels.length === 1) return first;
  const mono = new Float32Array(first.length);
  for (const channel of channels) for (let i = 0; i < mono.length; i += 1) mono[i]! += channel[i]! / channels.length;
  return mono;
}

/** Features of a track. `analyze` exports them for the measuring tool `tools/music/seams.ts`. */
export interface Features {
  /** Decimation factor from the track rate to the analysis rate. */
  readonly decimation: number;
  /** Number of FFT frames. */
  readonly frames: number;
  /** Onset strength of each frame. */
  readonly onset: Float64Array;
  /** Number of blocks. */
  readonly blocks: number;
  /** 12 harmony values of each block, unit length. */
  readonly chroma: Float64Array;
  /** BANDS timbre values of each block, z-normalized over the track. */
  readonly bands: Float64Array;
  /** Loudness of each block in decibels. */
  readonly loudness: Float64Array;
}

export function analyze(mono: Float32Array, sampleRate: number, settings: LoopSettings): Features {
  const decimation = Math.max(1, Math.round(sampleRate / settings.analysisRate));
  const rate = sampleRate / decimation;
  const length = Math.floor(mono.length / decimation);
  const low = new Float64Array(length);
  // A box average is a rough low-pass filter. It is enough for features.
  for (let i = 0; i < length; i += 1) {
    let sum = 0;
    for (let k = 0; k < decimation; k += 1) sum += mono[i * decimation + k]!;
    low[i] = sum / decimation;
  }

  const { fftSize, hop, blockFrames } = settings;
  const frames = Math.floor((length - fftSize) / hop) + 1;
  if (frames < blockFrames * 4) throw new Error("The track is too short for a loop.");
  const bins = fftSize / 2;
  const window = new Float64Array(fftSize);
  for (let i = 0; i < fftSize; i += 1) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / fftSize);

  const pitchClass = new Int8Array(bins).fill(-1);
  const band = new Int8Array(bins).fill(-1);
  const bandHigh = Math.min(BAND_HIGH_HZ, rate / 2);
  for (let k = 1; k < bins; k += 1) {
    const hz = (k * rate) / fftSize;
    if (hz >= CHROMA_LOW_HZ && hz <= CHROMA_HIGH_HZ) {
      pitchClass[k] = (((Math.round(12 * Math.log2(hz / 440) + 69) % 12) + 12) % 12);
    }
    if (hz >= BAND_LOW_HZ && hz < bandHigh) {
      band[k] = Math.min(BANDS - 1, Math.floor((BANDS * Math.log(hz / BAND_LOW_HZ)) / Math.log(bandHigh / BAND_LOW_HZ)));
    }
  }

  const blocks = Math.floor(frames / blockFrames);
  const chroma = new Float64Array(blocks * 12);
  const bands = new Float64Array(blocks * BANDS);
  const loudness = new Float64Array(blocks);
  const onset = new Float64Array(frames);
  const fft = new Fft(fftSize);
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  let previous = new Float64Array(bins);
  let current = new Float64Array(bins);

  for (let f = 0; f < frames; f += 1) {
    const offset = f * hop;
    for (let i = 0; i < fftSize; i += 1) re[i] = low[offset + i]! * window[i]!;
    im.fill(0);
    fft.transform(re, im);
    const block = Math.floor(f / blockFrames);
    const inBlock = block < blocks;
    let energy = 0;
    let flux = 0;
    for (let k = 1; k < bins; k += 1) {
      const power = re[k]! * re[k]! + im[k]! * im[k]!;
      energy += power;
      // Log magnitude for the onset curve: soft and loud notes count alike.
      current[k] = Math.log1p(10 * Math.sqrt(power));
      if (f > 0) flux += Math.max(0, current[k]! - previous[k]!);
      if (!inBlock) continue;
      const pitch = pitchClass[k]!;
      if (pitch >= 0) chroma[block * 12 + pitch]! += Math.sqrt(power);
      const b = band[k]!;
      if (b >= 0) bands[block * BANDS + b]! += power;
    }
    onset[f] = flux;
    if (inBlock) loudness[block]! += energy;
    [previous, current] = [current, previous];
  }

  for (let block = 0; block < blocks; block += 1) {
    loudness[block] = 10 * Math.log10(loudness[block]! / blockFrames + EPSILON);
    let norm = 0;
    for (let p = 0; p < 12; p += 1) norm += chroma[block * 12 + p]! ** 2;
    norm = Math.sqrt(norm) + EPSILON;
    for (let p = 0; p < 12; p += 1) chroma[block * 12 + p]! /= norm;
    for (let b = 0; b < BANDS; b += 1) bands[block * BANDS + b] = Math.log10(bands[block * BANDS + b]! + EPSILON);
  }
  for (let b = 0; b < BANDS; b += 1) {
    let mean = 0;
    for (let block = 0; block < blocks; block += 1) mean += bands[block * BANDS + b]!;
    mean /= blocks;
    let variance = 0;
    for (let block = 0; block < blocks; block += 1) variance += (bands[block * BANDS + b]! - mean) ** 2;
    const deviation = Math.sqrt(variance / blocks) + EPSILON;
    for (let block = 0; block < blocks; block += 1) {
      bands[block * BANDS + b] = (bands[block * BANDS + b]! - mean) / deviation;
    }
  }
  return { decimation, frames, onset, blocks, chroma, bands, loudness };
}

function median(values: Float64Array): number {
  const sorted = [...values].sort((x, y) => x - y);
  return sorted[Math.floor(sorted.length / 2)]!;
}

/** A loop candidate in FFT frames. */
interface Candidate {
  readonly start: number;
  readonly end: number;
  /** Mean harmony and timbre distance of the two windows. */
  readonly cost: number;
  /** Correlation of the onset curves of the two windows, -1 to 1. */
  readonly rhythm: number;
}

/** The best pair of blocks for each loop length, in blocks. */
function coarseSearch(features: Features, sampleRate: number, settings: LoopSettings): { start: number; end: number; cost: number }[] {
  const { blocks, chroma, bands, loudness } = features;
  const blockSeconds = (settings.hop * settings.blockFrames * features.decimation) / sampleRate;
  const half = Math.max(1, Math.round(settings.matchSeconds / blockSeconds));
  const trackSeconds = blocks * blockSeconds;
  const minLag = Math.ceil(Math.max(settings.minLoopSeconds, settings.minLoopShare * trackSeconds) / blockSeconds);
  const loudEnough = median(loudness) - settings.quietDecibels;
  const sums = new Float64Array(blocks + 1);
  const window = 2 * half + 1;
  const bestByLag: { start: number; end: number; cost: number }[] = [];

  for (let lag = minLag; lag < blocks - 2 * half; lag += 1) {
    const count = blocks - lag;
    for (let i = 0; i < count; i += 1) {
      const j = i + lag;
      let harmony = 0;
      for (let p = 0; p < 12; p += 1) harmony += (chroma[i * 12 + p]! - chroma[j * 12 + p]!) ** 2;
      let timbre = 0;
      for (let b = 0; b < BANDS; b += 1) timbre += (bands[i * BANDS + b]! - bands[j * BANDS + b]!) ** 2;
      sums[i + 1] = sums[i]! + settings.chromaWeight * harmony + (settings.bandWeight * timbre) / BANDS;
    }
    let best: { start: number; end: number; cost: number } | undefined;
    for (let a = half; a + half < count; a += 1) {
      const b = a + lag;
      if (loudness[a]! < loudEnough || loudness[b]! < loudEnough) continue;
      const cost = (sums[a + half + 1]! - sums[a - half]!) / window;
      if (!best || cost < best.cost) best = { start: a, end: b, cost };
    }
    if (best) bestByLag.push(best);
  }
  if (bestByLag.length === 0) throw new Error("The track has no loud part that is long enough for a loop.");
  return bestByLag;
}

/** Normalized correlation of `x[xFrom ...]` and `y[yFrom ...]` over `length` values. */
function correlate(x: ArrayLike<number>, xFrom: number, y: ArrayLike<number>, yFrom: number, length: number): number {
  let meanX = 0;
  let meanY = 0;
  for (let i = 0; i < length; i += 1) {
    meanX += x[xFrom + i]!;
    meanY += y[yFrom + i]!;
  }
  meanX /= length;
  meanY /= length;
  let xy = 0;
  let xx = 0;
  let yy = 0;
  for (let i = 0; i < length; i += 1) {
    const u = x[xFrom + i]! - meanX;
    const v = y[yFrom + i]! - meanY;
    xy += u * v;
    xx += u * u;
    yy += v * v;
  }
  return xy / Math.sqrt(xx * yy + EPSILON);
}

/** Moves the start of a candidate by up to `range` frames, so the onset curves of the two windows line up. */
function alignRhythm(features: Features, start: number, end: number, cost: number, half: number, range: number): Candidate {
  const { onset, frames } = features;
  let best: Candidate = { start, end, cost, rhythm: -1 };
  for (let shift = -range; shift <= range; shift += 1) {
    const candidate = start + shift;
    const from = Math.min(half, candidate, end);
    const span = from + Math.min(half, frames - end);
    if (span < 2 * range) continue;
    const rhythm = correlate(onset, candidate - from, onset, end - from, span);
    if (rhythm > best.rhythm) best = { start: candidate, end, cost, rhythm };
  }
  return best;
}

/** Onset curve of `mono[from, from + length)` with a short FFT and a small step, for a timing of about 1 ms. */
function fineOnset(mono: Float32Array, from: number, length: number, decimation: number, settings: LoopSettings): Float64Array {
  const size = settings.fineFftSize;
  const low = new Float64Array(Math.floor(length / decimation));
  for (let i = 0; i < low.length; i += 1) {
    let sum = 0;
    for (let k = 0; k < decimation; k += 1) sum += mono[from + i * decimation + k] ?? 0;
    low[i] = sum / decimation;
  }
  const frames = Math.max(0, Math.floor((low.length - size) / settings.fineHop) + 1);
  const curve = new Float64Array(frames);
  const fft = new Fft(size);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const bins = size / 2;
  let previous = new Float64Array(bins);
  let current = new Float64Array(bins);
  for (let f = 0; f < frames; f += 1) {
    for (let i = 0; i < size; i += 1) re[i] = low[f * settings.fineHop + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
    im.fill(0);
    fft.transform(re, im);
    let flux = 0;
    for (let k = 1; k < bins; k += 1) {
      current[k] = Math.log1p(10 * Math.hypot(re[k]!, im[k]!));
      if (f > 0) flux += Math.max(0, current[k]! - previous[k]!);
    }
    curve[f] = flux;
    [previous, current] = [current, previous];
  }
  return curve;
}

/** Finds the loop points of a track. Throws when the track has no usable loop. */
export function findLoop(mono: Float32Array, sampleRate: number, settings: LoopSettings): LoopPoints {
  const features = analyze(mono, sampleRate, settings);
  const { blockFrames, hop } = settings;
  const frameSamples = hop * features.decimation;
  const onsetHalf = Math.round((settings.matchSeconds * sampleRate) / frameSamples);

  // 1 and 2: the best pair for each loop length, with the beats lined up, ranked by sound and rhythm.
  const candidates = coarseSearch(features, sampleRate, settings).map((block) =>
    alignRhythm(features, block.start * blockFrames, block.end * blockFrames, block.cost, onsetHalf, blockFrames / 2),
  );
  // The sound ranks the candidates. A rhythm term made the seams worse in tests with real tracks,
  // because most tracks have no rigid tempo over their whole length (see the decision log).
  const lowest = Math.min(...candidates.map((candidate) => candidate.cost));
  // The longest loop that is almost as good as the best one. A long loop repeats less often.
  const chosen = candidates.filter((candidate) => candidate.cost <= lowest * (1 + settings.lengthTolerance)).at(-1)!;

  // 3: fine onset curves move the start by up to one frame, in steps of about 1 ms.
  const crossfade = Math.round(settings.crossfadeSeconds * sampleRate);
  const end = chosen.end * frameSamples;
  const rough = chosen.start * frameSamples;
  const fineStep = settings.fineHop * features.decimation;
  const steps = Math.ceil(frameSamples / fineStep);
  const range = steps * fineStep;
  const half = Math.min(settings.matchSeconds * sampleRate, rough - range - crossfade, mono.length - end - range);
  if (half < sampleRate) throw new Error("The loop points lie too near to the track ends.");
  const endCurve = fineOnset(mono, end - half, 2 * half, features.decimation, settings);
  const startCurve = fineOnset(mono, rough - half - range, 2 * half + 2 * range, features.decimation, settings);
  let fine = rough;
  let bestFine = -Infinity;
  for (let k = -steps; k <= steps; k += 1) {
    const score = correlate(startCurve, k + steps, endCurve, 0, endCurve.length);
    if (score > bestFine) {
      bestFine = score;
      fine = rough + k * fineStep;
    }
  }

  // 4: the waveform moves the start by less than one fine step, so the low notes keep their phase.
  const sampleHalf = Math.round(settings.sampleMatchSeconds * sampleRate);
  let start = fine;
  let bestWave = -Infinity;
  for (let shift = -fineStep; shift <= fineStep; shift += 1) {
    const candidate = fine + shift;
    const score = correlate(mono, candidate - sampleHalf, mono, end - sampleHalf, 2 * sampleHalf);
    if (score > bestWave) {
      bestWave = score;
      start = candidate;
    }
  }
  const correlation = correlate(mono, start - crossfade, mono, end - crossfade, crossfade);
  return { start, end, crossfade, cost: chosen.cost, rhythm: chosen.rhythm, correlation };
}

/** Loop points that a person set by ear, in seconds. The search does not run. */
export function loopAt(mono: Float32Array, sampleRate: number, startSeconds: number, endSeconds: number, settings: LoopSettings): LoopPoints {
  const crossfade = Math.round(settings.crossfadeSeconds * sampleRate);
  const start = Math.round(startSeconds * sampleRate);
  const end = Math.round(endSeconds * sampleRate);
  if (start < crossfade || end > mono.length || end <= start + crossfade) {
    throw new Error(`The loop ${startSeconds} s to ${endSeconds} s does not fit the track.`);
  }
  const correlation = correlate(mono, start - crossfade, mono, end - crossfade, crossfade);
  return { start, end, crossfade, cost: 0, rhythm: 0, correlation };
}

/**
 * Blends the last `loop.crossfade` samples before `loop.end` into the audio before `loop.start`, in place.
 * The gains keep the loudness constant for the measured correlation of the two parts.
 * Each channel must hold the original audio up to at least `loop.end`.
 */
export function blendLoop(channels: readonly Float32Array[], loop: LoopPoints): void {
  const { start, end, crossfade } = loop;
  if (start < crossfade || end <= start + crossfade) throw new Error("The loop points do not fit the blend.");
  if (channels.some((channel) => channel.length < end)) throw new Error("A channel ends before the loop end.");
  const r = Math.max(0, loop.correlation);
  for (const channel of channels) {
    for (let i = 0; i < crossfade; i += 1) {
      // Raised cosine: smooth at both ends of the blend. The part before `start` stays unchanged,
      // because the blend lies after it (`end - crossfade > start`).
      const p = Math.sin(((i + 0.5) / crossfade) * (Math.PI / 2)) ** 2;
      const q = 1 - p;
      const gain = 1 / Math.sqrt(q * q + p * p + 2 * r * q * p);
      channel[end - crossfade + i] = gain * (q * channel[end - crossfade + i]! + p * channel[start - crossfade + i]!);
    }
  }
}

/** Returns new channels that end at `loop.end`, with the blend of `blendLoop`. */
export function applyLoop(channels: readonly Float32Array[], loop: LoopPoints): Float32Array[] {
  const outputs = channels.map((channel) => channel.slice(0, loop.end));
  blendLoop(outputs, loop);
  return outputs;
}
