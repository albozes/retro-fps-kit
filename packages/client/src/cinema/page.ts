import { TICK_RATE, getLevel } from "@kit/sim";
import quality from "../data/quality.json" with { type: "json" };
import { byId } from "../ui/dom.ts";
import { GameView } from "../view/gameView.ts";
import type { CinemaPage, Cue } from "./api.ts";
import { createCard } from "./cards.ts";
import { ScenePlayer, playShot } from "./player.ts";
import { frameTimes } from "./shot.ts";

/**
 * The page that the render tool drives. Nothing moves on its own here: the tool asks for each
 * frame, and the page sends its raw pixels back.
 */
// A tall picture (9:16) has as many retro lines more as it is higher, so the hard pixels have the size of the wide film.
if (window.innerHeight > window.innerWidth) quality.retro.renderHeight = Math.round((quality.retro.renderHeight * 16) / 9);

const problems: string[] = [];
function problem(message: string): void {
  problems.push(message);
  byId("error").textContent = problems.join("\n");
}

/** The effects use Math.random. A fixed row of numbers gives the same sparks in each render. */
let seed = 1;
Math.random = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
};

/** What the tool films now. `show` draws one frame and gives the canvas with the picture. */
interface Take {
  readonly frames: number;
  show(frame: number): HTMLCanvasElement;
  /** Moves the action to this frame without a picture. */
  pass?(frame: number): void;
  /** The HUD of the last frame that `show` drew. */
  hud?(): Promise<HTMLCanvasElement>;
  result(): { cues: Cue[]; hash: number; tick: number };
}
let take: Take | undefined;

async function post(address: string, body: Uint8Array<ArrayBuffer>): Promise<void> {
  const answer = await fetch(address, { method: "POST", body });
  if (!answer.ok) throw new Error(`The render tool did not take the picture: ${answer.status}.`);
}

function pixels(canvas: HTMLCanvasElement): Uint8Array<ArrayBuffer> {
  const gl = canvas.getContext("webgl2")!;
  const { drawingBufferWidth: width, drawingBufferHeight: height } = gl;
  const data = new Uint8Array(width * height * 4);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
  // In the same task as the draw call, so the browser has not cleared the picture yet.
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, data);
  return data;
}

function check(): void {
  if (problems.length > 0) throw new Error(problems.join("\n"));
}

const page: CinemaPage = {
  async shot(scene, name, { fps, look, hud }) {
    const shot = scene.shots[name];
    if (!shot) throw new Error(`The scene "${scene.id}" has no shot "${name}". It has: ${Object.keys(scene.shots).join(", ")}.`);
    const view = new GameView(byId<HTMLCanvasElement>("view"), look, problem);
    if (hud && shot.camera.type !== "eyes") throw new Error(`The shot "${name}" shows no eyes of a person, so it has no HUD.`);
    const layer = hud ? new (await import("./hudLayer.ts")).HudLayer(getLevel(scene.level)) : undefined;
    const player = new ScenePlayer(view, scene, shot, layer);
    await player.ready(() => {
      seed = 1;
      // Some views (the mini-map) look at the clock. A clock that only counts gives the same film each time.
      let clock = performance.now();
      performance.now = () => (clock += 1000 / TICK_RATE);
    });
    const times = frameTimes(shot, fps);
    const pass = (frame: number) => player.show(times[frame]!, frame / Math.max(1, times.length - 1), frame === 0 ? 0 : 1 / fps);
    take = {
      frames: times.length,
      pass,
      show(frame) {
        pass(frame);
        view.render();
        return view.canvas;
      },
      ...(layer ? { hud: () => layer.picture() } : {}),
      result: () => ({ cues: player.cues, hash: player.run.hash(), tick: Math.round(player.run.seconds() * TICK_RATE) }),
    };
    check();
    return { frames: times.length, width: view.canvas.width, height: view.canvas.height };
  },
  async card(card, { fps }) {
    const { canvas, show, cues } = await createCard(byId<HTMLCanvasElement>("view"), card);
    const frames = Math.round(card.seconds * fps);
    take = {
      frames,
      show(frame) {
        show(frame / fps);
        return canvas;
      },
      result: () => ({ cues, hash: 0, tick: 0 }),
    };
    return { frames, width: canvas.width, height: canvas.height };
  },
  async stream(from, to, address, { width, height, fps, bitrate, fadeIn = 0, fadeOut = 0 }) {
    if (!take) throw new Error("Call shot() or card() first.");
    let parts: Uint8Array<ArrayBuffer>[] = [];
    let failed: Error | undefined;
    const encoder = new VideoEncoder({
      output(chunk) {
        const part = new Uint8Array(chunk.byteLength);
        chunk.copyTo(part);
        parts.push(part);
      },
      error: (error) => (failed = error),
    });
    encoder.configure({ codec: "avc1.640034", width, height, bitrate, framerate: fps, hardwareAcceleration: "prefer-hardware", latencyMode: "realtime", avc: { format: "annexb" } });
    // The drawing does not wait for the way to the tool. The parts arrive one after the other.
    let sent = Promise.resolve();
    const send = () => {
      if (failed) throw failed;
      const ready = parts;
      parts = [];
      if (ready.length > 0) sent = sent.then(async () => post(address, new Uint8Array(await new Blob(ready).arrayBuffer())));
      sent.catch((error: unknown) => (failed = error as Error));
    };
    const large = new OffscreenCanvas(width, height);
    const pen = large.getContext("2d", { alpha: false })!;
    const end = Math.min(to, take.frames);
    for (let frame = from; frame < end; frame += 1) {
      const canvas = take.show(frame);
      pen.imageSmoothingEnabled = canvas.width >= width;
      pen.drawImage(canvas, 0, 0, width, height);
      pen.imageSmoothingEnabled = true;
      if (take.hud) pen.drawImage(await take.hud(), 0, 0, width, height);
      const light = Math.min(1, fadeIn > 0 ? (frame - from) / fadeIn : 1, fadeOut > 0 ? (end - 1 - frame) / fadeOut : 1);
      if (light < 1) {
        pen.fillStyle = `rgba(0, 0, 0, ${1 - light})`;
        pen.fillRect(0, 0, width, height);
      }
      const picture = new VideoFrame(large, { timestamp: Math.round((frame * 1e6) / fps), duration: Math.round(1e6 / fps) });
      // A whole picture each half second, so an editor can jump to each place quickly.
      encoder.encode(picture, { keyFrame: (frame - from) % Math.round(fps / 2) === 0 });
      picture.close();
      while (encoder.encodeQueueSize > 8) await new Promise((done) => encoder.addEventListener("dequeue", done, { once: true }));
      if (parts.length >= 15) send();
    }
    await encoder.flush();
    send();
    await sent;
    encoder.close();
    check();
  },
  skip(frames) {
    for (let frame = 0; frame < frames; frame += 1) take?.pass?.(frame);
  },
  async render(from, to, address) {
    if (!take) throw new Error("Call shot() or card() first.");
    let sent: Promise<unknown> = Promise.resolve();
    for (let frame = from; frame < Math.min(to, take.frames); frame += 1) {
      const body = pixels(take.show(frame));
      // One frame is on its way while the next one draws.
      await sent;
      sent = fetch(address, { method: "POST", body }).then((answer) => {
        if (!answer.ok) throw new Error(`The render tool did not take frame ${frame}: ${answer.status}.`);
      });
    }
    await sent;
    check();
  },
  async live(scene, name, look) {
    const view = new GameView(byId<HTMLCanvasElement>("view"), look, problem);
    const { frame, player } = await playShot(view, scene, name);
    const length = frameTimes(scene.shots[name]!, TICK_RATE).length / TICK_RATE;
    const gaps: number[] = [];
    const began = performance.now();
    await new Promise<void>((done, fail) => {
      let last = began;
      const tick = (): void => {
        const now = performance.now();
        gaps.push(now - last);
        try {
          if (frame((now - last) / 1000)) return done();
        } catch (error) {
          return fail(error as Error);
        }
        last = now;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    check();
    return { seconds: (performance.now() - began) / 1000, length, frames: gaps.length, slowest: Math.max(...gaps), hash: player.run.hash(), tick: Math.round(player.run.seconds() * TICK_RATE) };
  },
  result() {
    if (!take) throw new Error("Call shot() or card() first.");
    return take.result();
  },
};
Object.assign(window, { cinema: page });
