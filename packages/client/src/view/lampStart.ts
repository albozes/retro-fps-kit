import { hash01 } from "@kit/sim";

/** Seconds, if nothing else is said. Two strikes at most: more flashes in one second can hurt people. */
const START = { strikes: 2, strikeEvery: 0.42, on: 0.95, glare: 0.8, settle: 0.5, tremble: 0.4 };
const STOP = { surge: 0.12, glare: 0.35, end: 0.45 };
const ROOM = { fall: 0.35, rise: 1.6, glare: 0.35, settle: 0.6 };


const smooth = (t: number): number => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};

/**
 * The brightness of a lamp that gets its power back, `t` seconds after that: it strikes two times and stays dark, then it
 * comes on too bright, trembles and settles at 1. The seed gives each lamp its own strikes. Before 0 it is dark.
 */
export function lampStart(t: number, seed: number): number {
  if (t < 0) return 0;
  if (t < START.on) {
    const strike = Math.floor(t / START.strikeEvery);
    if (strike >= START.strikes) return 0;
    const since = t - strike * START.strikeEvery - 0.18 * hash01(seed, strike * 3);
    return since >= 0 && since < 0.06 + 0.08 * hash01(seed, strike * 3 + 1) ? 0.35 + 0.3 * strike : 0;
  }
  const since = t - START.on;
  const tremble = since < START.tremble ? 1 - 0.22 * hash01(seed, 50 + Math.floor(since * 20)) : 1;
  return (1 + START.glare * Math.exp(-since / START.settle)) * tremble;
}

/** The brightness of a lamp that loses its power, `t` seconds after that: a short surge, one dip, then dark. Before 0 it is 1. */
export function lampStop(t: number, seed: number): number {
  if (t < 0) return 1;
  if (t < STOP.surge) return 1 + STOP.glare;
  const part = (t - STOP.surge) / (STOP.end * (0.7 + 0.6 * hash01(seed, 9)));
  return part >= 1 ? 0 : (1 - part) * (part > 0.3 && part < 0.5 ? 0.15 : 0.8);
}

/**
 * The even light of the rooms while the power changes: from `from` down to `low`, then after `wait` seconds up to `to`, for a
 * moment too bright. It has no flicker: it fills the whole picture.
 */
export function roomStart(t: number, wait: number, from: number, low: number, to: number): number {
  const since = t - wait;
  if (since < 0) return from + (low - from) * smooth(t / ROOM.fall);
  const after = since - ROOM.rise;
  const glare = ROOM.glare * (after < 0 ? smooth(1 + after / (ROOM.rise * 0.5)) : Math.exp(-after / ROOM.settle));
  return low + (to * (1 + glare) - low) * smooth(since / ROOM.rise);
}

/** The brightness of a lamp on weak power: it always trembles a little, around 1. It never jumps: a hard dip looks like a fault of the picture. */
export function lampWeak(t: number, seed: number): number {
  return 0.93 + 0.07 * Math.sin(t * 9 + seed * 1.7) * Math.sin(t * 3.1 + seed * 2.9);
}

/**
 * The light goes away for a while and comes back, again and again: 1 is normal, 0 is dark. About every `everySeconds` it
 * fades out in `fadeSeconds`, stays dark for `darkSeconds` and fades in again. The first time is after one full pause.
 */
export function lampEbb(t: number, { everySeconds, darkSeconds, fadeSeconds }: { readonly everySeconds: number; readonly darkSeconds: number; readonly fadeSeconds: number }): number {
  const round = Math.floor(t / everySeconds);
  if (round < 1) return 1;
  // Not a clock: each round starts a little earlier or later.
  const since = t - round * everySeconds - 0.3 * everySeconds * hash01(round, 77);
  if (since < 0) return 1;
  return 1 - smooth(since / fadeSeconds) + smooth((since - fadeSeconds - darkSeconds) / (fadeSeconds * 1.5));
}
