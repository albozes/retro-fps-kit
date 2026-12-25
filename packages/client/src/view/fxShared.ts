import { DataTexture } from "three";
import quality from "../data/quality.json" with { type: "json" };

/** A small random generator, so the patterns are the same in each run. */
export function random(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}

let spot: DataTexture | undefined;

/** A soft round spot for dust points and motes. All effects share one texture. */
export function spotTexture(): DataTexture {
  if (spot) return spot;
  const size = 32;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const d = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) / (size / 2);
      const index = (y * size + x) * 4;
      data[index] = data[index + 1] = data[index + 2] = 255;
      data[index + 3] = Math.round(255 * Math.max(0, 1 - d) ** 2);
    }
  }
  spot = new DataTexture(data, size, size);
  spot.needsUpdate = true;
  return spot;
}

const mostParticles = Math.max(...Object.values(quality.tiers).map((tier) => tier.maxParticles));

/**
 * The part of an effect that a quality tier shows: 1 on the tier with the most particles.
 * `minShare` keeps an effect readable on the low tier. Without a tier value the share is 1.
 */
export function tierShare(maxParticles: number | undefined, minShare: number): number {
  if (maxParticles === undefined) return 1;
  return Math.min(1, Math.max(minShare, maxParticles / mostParticles));
}

/** Reads tuning values from a data file. Each bad value stops with its path, for example `fire.flames.rate`. */
export class TuningReader {
  private readonly file: string;
  private readonly data: Record<string, unknown>;
  private readonly path: string;

  constructor(file: string, data: Record<string, unknown>, path: string) {
    this.file = file;
    this.data = data;
    this.path = path;
  }

  private at(key: string): string {
    return this.path ? `${this.path}.${key}` : key;
  }

  private fail(key: string, need: string): never {
    throw new Error(`${this.file}: "${this.at(key)}" must be ${need}.`);
  }

  child(key: string): TuningReader {
    const value = this.data[key];
    if (typeof value !== "object" || value === null || Array.isArray(value)) this.fail(key, "an object");
    return new TuningReader(this.file, value as Record<string, unknown>, this.at(key));
  }

  number(key: string, min = 0, max = Infinity): number {
    const value = this.data[key];
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
      this.fail(key, max === Infinity ? `a number of ${min} or more` : `a number from ${min} to ${max}`);
    }
    return value;
  }

  /** Two numbers [low, high] with low <= high. */
  range(key: string, min = -Infinity): [number, number] {
    const value = this.data[key];
    if (!Array.isArray(value) || value.length !== 2 || !value.every((n) => typeof n === "number" && Number.isFinite(n) && n >= min) || value[0] > value[1]) {
      this.fail(key, "two numbers [low, high] with low <= high");
    }
    return [value[0], value[1]];
  }

  /** Three numbers above 0. */
  size(key: string): [number, number, number] {
    const value = this.data[key];
    if (!Array.isArray(value) || value.length !== 3 || !value.every((n) => typeof n === "number" && n > 0)) this.fail(key, "three numbers above 0");
    return [value[0], value[1], value[2]];
  }

  color(key: string): string {
    const value = this.data[key];
    if (typeof value !== "string" || !/^#[0-9a-fA-F]{6}$/.test(value)) this.fail(key, 'a hex color, for example "#ffaa55"');
    return value;
  }

  /** A list of [hertz, weight] pairs. */
  waves(key: string): [number, number][] {
    const value = this.data[key];
    const pair = (item: unknown) => Array.isArray(item) && item.length === 2 && item.every((n) => typeof n === "number" && n >= 0);
    if (!Array.isArray(value) || !value.every(pair)) this.fail(key, "a list of [hertz, weight] pairs");
    return value as [number, number][];
  }
}
