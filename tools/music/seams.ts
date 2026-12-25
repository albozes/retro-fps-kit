// Finds the loop points of each track of the game with the game's own search, and writes a seam preview
// for a listening check: the last seconds before the loop end, then the jump, then the first seconds of the loop.
//
// Usage: node tools/music/seams.ts [file name filter]
// Tuning: LOOP_SETTINGS='{"lengthTolerance":0}' node tools/music/seams.ts overrides values of game/data/view/music.json.
// Output: review/music/<track>-seam.wav and a table of the loop points.
// Needs ffmpeg in the PATH (decodes the mp3 files and writes the wav files).

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import music from "@game/data/view/music.json" with { type: "json" };
import { applyLoop, findLoop, mixToMono } from "../../packages/client/src/audio/loopPoints.ts";
import { measureSeam } from "./seamCheck.ts";
import type { SeamReport } from "./seamCheck.ts";
import { gameFolder, projectFolder } from "../build/gameFolder.ts";

const root = projectFolder;
/** The music lies in `assets/music/` of the game, or in `art/music/`. */
const musicFolder = [join(gameFolder, "assets/music"), join(root, "art/music")].find(existsSync)!;
const outFolder = join(root, "review/music");
const PREVIEW_SECONDS = 8;
const CHANNELS = 2;

function decode(file: string): { channels: Float32Array[]; sampleRate: number } {
  const probe = execFileSync("ffprobe", ["-v", "error", "-select_streams", "a:0", "-show_entries", "stream=sample_rate", "-of", "csv=p=0", file]);
  const sampleRate = Number(probe.toString().trim());
  if (!sampleRate) throw new Error(`ffprobe found no sample rate in ${file}.`);
  const raw = execFileSync("ffmpeg", ["-v", "error", "-i", file, "-f", "f32le", "-ac", String(CHANNELS), "-"], {
    maxBuffer: 1 << 30,
  });
  const interleaved = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
  const length = interleaved.length / CHANNELS;
  const channels = Array.from({ length: CHANNELS }, (_, c) => {
    const channel = new Float32Array(length);
    for (let i = 0; i < length; i += 1) channel[i] = interleaved[i * CHANNELS + c]!;
    return channel;
  });
  return { channels, sampleRate };
}

/** Writes a wav file with ffmpeg. A temporary file in the same folder is renamed over the target. */
function writeWav(path: string, channels: Float32Array[], sampleRate: number): void {
  const length = channels[0]!.length;
  const interleaved = new Float32Array(length * CHANNELS);
  for (let i = 0; i < length; i += 1) for (let c = 0; c < CHANNELS; c += 1) interleaved[i * CHANNELS + c] = channels[c]![i]!;
  const temporary = `${path}.part.wav`;
  const input = Buffer.from(interleaved.buffer);
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "f32le", "-ar", String(sampleRate), "-ac", String(CHANNELS), "-i", "-", "-c:a", "pcm_s16le", temporary], { input });
  renameSync(temporary, path);
}

const filter = process.argv[2] ?? "";
const settings = { ...music.loop, ...JSON.parse(process.env.LOOP_SETTINGS ?? "{}") } as typeof music.loop;
const files = readdirSync(musicFolder).filter((name) => name.endsWith(".mp3") && name.includes(filter)).sort();
if (files.length === 0) throw new Error(`No mp3 file in ${musicFolder} matches "${filter}".`);
mkdirSync(outFolder, { recursive: true });

function describe(report: SeamReport): string {
  return (
    `novelty ${report.noveltyPercentile.toFixed(0).padStart(3)} %ile  beat slip ${report.beatSlipMs.toFixed(0).padStart(4)} ms ` +
    `(noise ${report.beatNoiseMs.toFixed(0)} ms, beat ${report.beatMs.toFixed(0)} ms)`
  );
}

const rows: string[] = [];
for (const name of files) {
  const { channels, sampleRate } = decode(join(musicFolder, name));
  const began = performance.now();
  const loop = findLoop(mixToMono(channels), sampleRate, settings);
  const milliseconds = performance.now() - began;
  const looped = applyLoop(channels, loop);
  const preview = Math.round(PREVIEW_SECONDS * sampleRate);
  const seam = looped.map((channel) => {
    const out = new Float32Array(2 * preview);
    out.set(channel.subarray(loop.end - preview, loop.end), 0);
    out.set(channel.subarray(loop.start, loop.start + preview), preview);
    return out;
  });
  const base = name.replace(/\.mp3$/, "");
  writeWav(join(outFolder, `${base}-seam.wav`), seam, sampleRate);
  // The stream of the game: intro and loop, then the loop once more. The plain loop repeats the whole file.
  const mono = mixToMono(looped);
  const stream = new Float32Array(loop.end + (loop.end - loop.start));
  stream.set(mono, 0);
  stream.set(mono.subarray(loop.start), loop.end);
  const original = mixToMono(channels);
  const plain = new Float32Array(2 * original.length);
  plain.set(original, 0);
  plain.set(original, original.length);
  const found = measureSeam(stream, sampleRate, loop.end, settings);
  const naive = measureSeam(plain, sampleRate, original.length, settings);
  const seconds = (samples: number) => (samples / sampleRate).toFixed(3).padStart(8);
  rows.push(
    `${base.padEnd(14)} track ${seconds(channels[0]!.length)} s  start ${seconds(loop.start)} s  end ${seconds(loop.end)} s  ` +
      `loop ${seconds(loop.end - loop.start)} s  cost ${loop.cost.toFixed(3)}  rhythm ${loop.rhythm.toFixed(2)}  r ${loop.correlation.toFixed(2)}  ${milliseconds.toFixed(0)} ms\n` +
      `${"".padEnd(14)} found: ${describe(found)}\n${"".padEnd(14)} plain: ${describe(naive)}`,
  );
}
console.log(rows.join("\n"));
console.log(`Seam previews: ${outFolder} (${PREVIEW_SECONDS} s before the jump, ${PREVIEW_SECONDS} s after it).`);
