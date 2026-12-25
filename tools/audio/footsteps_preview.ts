// Renders a listening check of the footstep engine with the game's own code: a scripted walk
// (stand, slow walk, run, stop, run, jump, land, stop) in four rooms (open field, courtyard, small room, hall).
//
// Usage: node tools/audio/footsteps_preview.ts
// Output: review/footsteps/<room>.wav and a list of the steps with their times.
// Needs ffmpeg in the PATH (decodes the mp3 files and writes the wav files).

import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import sfxData from "@game/data/view/sfx.json" with { type: "json" };
import { REVERBS, impulseResponse, roomMix } from "../../packages/client/src/audio/acoustics.ts";
import type { RoomProbe } from "../../packages/client/src/audio/acoustics.ts";
import { Footsteps } from "../../packages/client/src/audio/footsteps.ts";
import type { Walker } from "../../packages/client/src/audio/footsteps.ts";
import { Fft } from "../../packages/client/src/audio/fft.ts";
import { projectFolder } from "../build/gameFolder.ts";

const root = projectFolder;
const outFolder = join(root, "review/footsteps");
const RATE = 48_000;
const FRAME = 1 / 60;

/** The script: seconds and what the player does. */
const SCRIPT: readonly [number, Walker][] = [
  [0.6, { vx: 0, vz: 0, onGround: true, alive: true }],
  [2.4, { vx: 0, vz: -1.4, onGround: true, alive: true }],
  [3.0, { vx: 0, vz: -6.6, onGround: true, alive: true }],
  [1.0, { vx: 0, vz: 0, onGround: true, alive: true }],
  [1.0, { vx: 0, vz: -6.6, onGround: true, alive: true }],
  [0.69, { vx: 0, vz: -6.6, onGround: false, alive: true }],
  [1.2, { vx: 0, vz: -6.6, onGround: true, alive: true }],
  [2.0, { vx: 0, vz: 0, onGround: true, alive: true }],
];

const ROOMS: Readonly<Record<string, RoomProbe>> = {
  "1-open-field": { roof: 0, walls: 0, meters: 0 },
  "2-courtyard": { roof: 0, walls: 1, meters: 6 },
  "3-small-room": { roof: 1, walls: 1, meters: 3 },
  "4-hall": { roof: 1, walls: 1, meters: 18 },
};

function decodeMono(file: string): Float32Array {
  const raw = execFileSync("ffmpeg", ["-v", "error", "-i", file, "-f", "f32le", "-ac", "1", "-ar", String(RATE), "-"]);
  return new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
}

function writeWav(path: string, channels: Float32Array[]): void {
  const length = channels[0]!.length;
  const interleaved = new Float32Array(length * 2);
  for (let i = 0; i < length; i += 1) for (let c = 0; c < 2; c += 1) interleaved[i * 2 + c] = channels[c]![i]!;
  const temporary = `${path}.part.wav`;
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "f32le", "-ar", String(RATE), "-ac", "2", "-i", "-", "-c:a", "pcm_s16le", temporary], {
    input: Buffer.from(interleaved.buffer),
  });
  renameSync(temporary, path);
}

/** Plays a buffer at another rate, as AudioBufferSourceNode.playbackRate does (linear interpolation). */
function resample(clip: Float32Array, rate: number): Float32Array {
  const out = new Float32Array(Math.floor(clip.length / rate));
  for (let i = 0; i < out.length; i += 1) {
    const at = i * rate;
    const k = Math.floor(at);
    out[i] = clip[k]! + ((clip[k + 1] ?? 0) - clip[k]!) * (at - k);
  }
  return out;
}

/** FFT convolution. The output has the length of the signal plus the impulse response. */
function convolve(signal: Float32Array, response: Float32Array): Float32Array {
  let size = 2;
  while (size < signal.length + response.length) size *= 2;
  const fft = new Fft(size);
  const [ar, ai, br, bi] = [new Float64Array(size), new Float64Array(size), new Float64Array(size), new Float64Array(size)];
  ar.set(signal);
  br.set(response);
  fft.transform(ar, ai);
  fft.transform(br, bi);
  // The product, conjugated: a forward FFT of the conjugate gives the inverse FFT, conjugated and times the size.
  for (let i = 0; i < size; i += 1) {
    const re = ar[i]! * br[i]! - ai[i]! * bi[i]!;
    const im = ar[i]! * bi[i]! + ai[i]! * br[i]!;
    ar[i] = re;
    ai[i] = -im;
  }
  fft.transform(ar, ai);
  const out = new Float32Array(signal.length + response.length);
  for (let i = 0; i < out.length; i += 1) out[i] = ar[i]! / size;
  return out;
}

/**
 * The scale of a ConvolverNode with `normalize = true` (Web Audio spec, "ConvolverNode", normalization):
 * the RMS of all channels, a fixed calibration gain of 0.00125 at 44.1 kHz, and a floor for the RMS.
 */
function normalise(left: Float32Array, right: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < left.length; i += 1) sum += left[i]! ** 2 + right[i]! ** 2;
  const power = Math.max(0.000125, Math.sqrt(sum / (2 * left.length)));
  return (0.00125 * 44_100) / RATE / power;
}

// Seeded random numbers, so each run gives the same file.
let seed = 7;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

const clipFolder = join(root, "art/soundfx/steps");
const clips = new Map<string, Float32Array>();
for (const name of readdirSync(clipFolder).filter((file) => file.endsWith(".mp3")).sort()) {
  clips.set(name.replace(/\.mp3$/, ""), decodeMono(join(clipFolder, name)));
}
const groupClips = (group: string) => [...clips.keys()].filter((name) => name.replace(/-\d+$/, "") === group);

const total = SCRIPT.reduce((sum, [seconds]) => sum + seconds, 0) + 3;
const dry = new Float32Array(Math.ceil(total * RATE));
let time = 0;
let last = "";
const log: string[] = [];
const footsteps = new Footsteps(
  {
    step(group, volume, rate, delay) {
      const names = groupClips(group).filter((name) => name !== last);
      const name = names[Math.floor(random() * names.length)]!;
      last = name;
      const clip = resample(clips.get(name)!, rate);
      const start = Math.round((time + delay) * RATE);
      const gain = sfxData.volumes.step * volume;
      for (let i = 0; i < clip.length && start + i < dry.length; i += 1) dry[start + i]! += clip[i]! * gain;
      log.push(`${(time + delay).toFixed(2).padStart(6)} s  ${name.padEnd(20)} volume ${volume.toFixed(2)}`);
    },
  },
  random,
);
for (const [seconds, walker] of SCRIPT) {
  for (let t = 0; t < seconds - 1e-9; t += FRAME) {
    time += FRAME;
    footsteps.update({ id: 1, x: 0, y: 0, z: 0, ...walker }, [], FRAME, true);
  }
}
console.log(log.join("\n"));

mkdirSync(outFolder, { recursive: true });
const responses = new Map(REVERBS.map((name) => [name, impulseResponse(name, RATE, random)] as const));
for (const [room, probe] of Object.entries(ROOMS)) {
  const mix = roomMix(probe);
  const out = [new Float32Array(dry.length), new Float32Array(dry.length)];
  for (const c of [0, 1]) out[c]!.set(dry);
  for (const name of REVERBS) {
    if (mix[name] === 0) continue;
    const [left, right] = responses.get(name)!;
    const scale = normalise(left, right) * mix[name];
    [left, right].forEach((response, c) => {
      const wet = convolve(dry, response);
      for (let i = 0; i < dry.length; i += 1) out[c]![i]! += wet[i]! * scale;
    });
  }
  writeWav(join(outFolder, `${room}.wav`), out);
  const sends = REVERBS.map((name) => `${name} ${mix[name].toFixed(2)}`).join(", ");
  console.log(`review/footsteps/${room}.wav  (${sends})`);
}
