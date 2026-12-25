import { describe, expect, test } from "vitest";
import music from "@game/data/view/music.json" with { type: "json" };
import { applyLoop, findLoop, mixToMono } from "./loopPoints.ts";

const RATE = 24000;
const BEAT = 0.5;
const BAR = 4 * BEAT;
/** One chord progression of 4 bars. The correct loop length is a whole number of progressions. */
const PROGRESSION = 4 * BAR;

/** MIDI notes of the chords. Each bar has one chord. */
const VERSE = [
  [57, 60, 64, 69],
  [53, 57, 60, 65],
  [48, 52, 55, 60],
  [55, 59, 62, 67],
];
const BRIDGE = [
  [50, 53, 57, 62],
  [52, 56, 59, 64],
  [50, 53, 57, 62],
  [52, 56, 59, 64],
];
const INTRO = [[45, 52, 57, 64]];

const hz = (note: number) => 440 * 2 ** ((note - 69) / 12);

/** A small fixed-seed random generator, so each run makes the same song. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/**
 * A song with an intro (6 s, pad only), verse (4 progressions with drums), bridge (1 progression),
 * verse again (4 progressions) and a fade-out (8 s). Each bar starts its notes again, so repeated bars are equal.
 */
function makeSong(): { channels: Float32Array[]; verseStarts: number[]; fadeStart: number } {
  const sections: { chords: number[][]; bars: number; drums: boolean; fade?: boolean }[] = [
    { chords: INTRO, bars: 3, drums: false },
    { chords: VERSE, bars: 16, drums: true },
    { chords: BRIDGE, bars: 4, drums: true },
    { chords: VERSE, bars: 16, drums: true },
    { chords: VERSE, bars: 4, drums: true, fade: true },
  ];
  const totalBars = sections.reduce((sum, section) => sum + section.bars, 0);
  const barSamples = BAR * RATE;
  const left = new Float32Array(totalBars * barSamples);
  const right = new Float32Array(left.length);
  const noise = random(7);
  const drum = Float32Array.from({ length: 0.12 * RATE }, (_, i) => (noise() * 2 - 1) * Math.exp(-i / (0.02 * RATE)));
  const verseStarts: number[] = [];
  let bar = 0;
  let fadeStart = 0;
  for (const section of sections) {
    if (section.chords === VERSE && !section.fade) verseStarts.push(bar * BAR);
    if (section.fade) fadeStart = bar * BAR;
    for (let b = 0; b < section.bars; b += 1, bar += 1) {
      const chord = section.chords[b % section.chords.length]!;
      const offset = bar * barSamples;
      for (let i = 0; i < barSamples; i += 1) {
        const t = i / RATE;
        let value = 0;
        for (const note of chord) value += 0.12 * Math.sin(2 * Math.PI * hz(note) * t) * Math.exp(-t / 3);
        // Bass note on each beat.
        value += 0.25 * Math.sin(2 * Math.PI * hz(chord[0]! - 12) * (t % BEAT)) * Math.exp(-(t % BEAT) / 0.3);
        const gain = section.fade ? 1 - (b * barSamples + i) / (section.bars * barSamples) : 1;
        left[offset + i] = value * gain;
        right[offset + i] = value * gain * 0.9;
      }
      if (!section.drums) continue;
      for (let beat = 0; beat < 4; beat += 1) {
        const at = offset + beat * BEAT * RATE;
        const accent = beat === 0 ? 0.6 : 0.35;
        for (let i = 0; i < drum.length; i += 1) {
          const gain = section.fade ? 1 - (at + i - fadeStart * RATE) / (section.bars * barSamples) : 1;
          left[at + i]! += accent * drum[i]! * gain;
          right[at + i]! += accent * drum[i]! * gain;
        }
      }
    }
  }
  return { channels: [left, right], verseStarts, fadeStart };
}

describe("findLoop", () => {
  const song = makeSong();
  const loop = findLoop(mixToMono(song.channels), RATE, music.loop);

  test("the loop is a whole number of chord progressions, to the sample", () => {
    const progressions = (loop.end - loop.start) / (PROGRESSION * RATE);
    expect(Math.abs(progressions - Math.round(progressions)) * PROGRESSION * RATE).toBeLessThanOrEqual(1);
    expect(Math.round(progressions)).toBeGreaterThanOrEqual(1);
  });

  test("the loop stays out of the intro and the fade-out", () => {
    expect(loop.start / RATE).toBeGreaterThanOrEqual(song.verseStarts[0]!);
    expect(loop.end / RATE).toBeLessThanOrEqual(song.fadeStart);
  });

  test("the two sides of the jump have the same waveform", () => {
    expect(loop.correlation).toBeGreaterThan(0.99);
    expect(loop.rhythm).toBeGreaterThan(0.9);
  });

  test("the blended loop continues without a step at the jump", () => {
    const [left] = applyLoop(song.channels, loop);
    const out = left!;
    expect(out.length).toBe(loop.end);
    // The last sample of the loop, then the first sample of the loop: the same step as in the original.
    const jump = out[loop.start]! - out[loop.end - 1]!;
    const natural = song.channels[0]![loop.start]! - song.channels[0]![loop.start - 1]!;
    expect(Math.abs(jump - natural)).toBeLessThan(1e-3);
  });
});

describe("applyLoop", () => {
  test("a blend of two unrelated parts keeps the loudness", () => {
    const noise = random(3);
    const length = RATE * 4;
    const channel = Float32Array.from({ length }, () => noise() * 2 - 1);
    const crossfade = RATE;
    const loop = { start: crossfade, end: length, crossfade, cost: 0, rhythm: 0, correlation: 0 };
    const [out] = applyLoop([channel], loop);
    const rms = (data: Float32Array, from: number, to: number) => {
      let sum = 0;
      for (let i = from; i < to; i += 1) sum += data[i]! ** 2;
      return Math.sqrt(sum / (to - from));
    };
    const middle = length - crossfade / 2;
    const blended = rms(out!, middle - 2400, middle + 2400);
    const plain = rms(channel, 0, length);
    expect(20 * Math.log10(blended / plain)).toBeGreaterThan(-1);
    expect(20 * Math.log10(blended / plain)).toBeLessThan(1);
  });

  test("loop points that do not fit the blend are an error", () => {
    const channel = new Float32Array(1000);
    expect(() => applyLoop([channel], { start: 10, end: 900, crossfade: 100, cost: 0, rhythm: 0, correlation: 0 })).toThrow();
  });
});
