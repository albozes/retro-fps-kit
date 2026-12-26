import { music } from "@game/data/files.ts";
import musicData from "@game/data/view/music.json" with { type: "json" };
import { picturesLoaded } from "./afterPictures.ts";
import { blendLoop } from "./loopPoints.ts";
import type { LoopPoints } from "./loopPoints.ts";
import type { LoopReply, LoopRequest } from "./loopWorker.ts";
import type { MusicLoad, MusicState } from "./musicState.ts";
import { groupTracks, pickTrack } from "./tracks.ts";
import type { Track } from "./tracks.ts";
import { keepRunning } from "./unlock.ts";


/** The situations with their own music. A level plays the group with the id of its adventure. */
export type Scene = keyof typeof musicData.scenes;

/**
 * How one track follows the other. "cut": the old track stops at once, a short silence, then the new track starts
 * from its first note (a player action, a new area). "fade": a slow crossfade.
 */
export type Transition = "cut" | "fade";

/** A group that plays the files of another group: an adventure "valley" plays `mountains-<n>.mp3`. */
const groupNames: Readonly<Record<string, string>> = musicData.groups;

const manualLoops: Readonly<Record<string, { startSeconds: number; endSeconds: number }>> = musicData.loops;

/** A track ready to loop: cut at the loop end, with the blend in place. */
interface Looped {
  readonly buffer: AudioBuffer;
  /** Loop start in seconds. The loop end is the end of the buffer. */
  readonly loopStart: number;
  readonly loop: LoopPoints;
}

/** One track in memory. */
interface Entry {
  readonly track: Track;
  /** The first buffer that can play from the start: the decoded track, or the looped one when it is ready. */
  readonly playable: Promise<AudioBuffer>;
  readonly looped: Promise<Looped>;
}

interface Voice {
  readonly track: Track;
  source: AudioBufferSourceNode;
  readonly gain: GainNode;
  /** Context time of buffer position 0. */
  readonly origin: number;
  /** Context time when the voice begins to sound. */
  readonly begin: number;
  /** Set when the voice plays the looped buffer. Before that, it plays the decoded track without a loop. */
  looped?: Looped;
}

/**
 * A browser under test automation (Playwright) is silent. The tests run on a computer where somebody works.
 * The whole audio path still runs: decode, loop search, playback position. Only the output gain is 0.
 */
const SILENT = navigator.webdriver === true;

/** Tracks kept in memory. A decoded track of 3 minutes needs about 70 MB. */
const KEEP_TRACKS = 2;
/** Time from now to the change from the decoded track to the looped one. */
const SWAP_LEAD_SECONDS = 0.1;

/**
 * Plays the music. Each track plays its intro once, then loops between the points of the loop search.
 * A track starts as soon as it is decoded. When the loop search is done, the voice changes to the looped buffer
 * at the same sample. Both buffers are equal there, so the change cannot be heard.
 * A change of scene fades the old track out and the new one in.
 */
export class Music {
  private readonly context = new AudioContext();
  private readonly master = this.context.createGain();
  private readonly groups = groupTracks(music);
  private readonly worker = new Worker(new URL("./loopWorker.ts", import.meta.url), { type: "module" });
  private readonly pending = new Map<number, { resolve(loop: LoopPoints): void; reject(error: Error): void }>();
  private readonly entries = new Map<string, Entry>();
  /** Tracks that a preload picked, by group. `play` uses the pick, so the preloaded track plays. */
  private readonly picks = new Map<string, Track>();
  private readonly loads: MusicLoad[] = [];
  private readonly onError: (message: string) => void;
  private nextId = 0;
  private request = 0;
  private wanted?: string;
  private voice?: Voice;
  private locked = false;
  private lastError?: string;
  private lastTransition?: Transition;

  constructor(volume: number, onError: (message: string) => void) {
    this.onError = onError;
    this.master.connect(this.context.destination);
    this.master.gain.value = SILENT ? 0 : volume * volume;
    this.worker.addEventListener("message", (event: MessageEvent<LoopReply>) => {
      const reply = event.data;
      const waiting = this.pending.get(reply.id);
      this.pending.delete(reply.id);
      if ("error" in reply) waiting?.reject(new Error(reply.error));
      else waiting?.resolve(reply.loop);
    });
    this.worker.addEventListener("error", (event) => {
      for (const waiting of this.pending.values()) waiting.reject(new Error(event.message || "The loop search stopped."));
      this.pending.clear();
    });
    // Browsers start audio only after a click or a key press. A controller button does not count.
    keepRunning(this.context);
  }

  /** 0 to 1. The gain is the square, so the slider sounds even. */
  set volume(volume: number) {
    this.master.gain.setTargetAtTime(SILENT ? 0 : volume * volume, this.context.currentTime, 0.05);
  }

  scene(scene: Scene, transition: Transition = "cut"): void {
    this.play(musicData.scenes[scene], transition);
  }

  /**
   * Picks one track of the group at random and loads it, so a later `play` of the group starts at once.
   * The game calls this when the player opens an adventure.
   */
  preload(name: string): void {
    const group = groupNames[name] ?? name;
    const tracks = this.groups.get(group);
    if (!tracks || this.locked || group === this.wanted) return;
    const track = pickTrack(tracks, Math.random);
    this.picks.set(group, track);
    this.entry(track).playable.catch(() => {
      // `play` shows the error when the group plays.
    });
  }

  /** Fades the music out in `seconds` and plays nothing. The next `play` starts a track again. */
  stop(seconds: number): void {
    if (this.locked || this.wanted === undefined) return;
    this.wanted = undefined;
    ++this.request;
    this.fadeOut(seconds);
  }

  /** Plays one track of the group, picked at random. Nothing changes when the group already plays. */
  play(name: string, transition: Transition = "cut"): void {
    const group = groupNames[name] ?? name;
    if (this.locked || group === this.wanted) return;
    this.wanted = group;
    const token = ++this.request;
    const tracks = this.groups.get(group);
    if (!tracks) {
      this.fadeOut(musicData.transitions.cut.outSeconds);
      // A game without any music file is silent.
      if (this.groups.size === 0) return;
      this.fail(`No music for "${group}". Add assets/music/${group}.mp3 or assets/music/${group}-1.mp3 to the game.`);
      return;
    }
    const track = this.picks.get(group) ?? pickTrack(tracks, Math.random);
    this.picks.delete(group);
    this.begin(track, transition, () => token === this.request);
  }

  /**
   * Debug: plays one track from `secondsBefore` seconds before its loop end, so the jump comes soon.
   * Scene changes stop until the page reloads.
   */
  audition(name: string, secondsBefore: number): void {
    const track = [...this.groups.values()].flat().find((candidate) => candidate.name === name);
    if (!track) {
      this.fail(`No music file is called "${name}".`);
      return;
    }
    this.locked = true;
    this.wanted = track.group;
    // The start position needs the loop end, so this waits for the loop search.
    this.entry(track).looped.then(
      (looped) => this.start(track, looped.buffer, Math.max(0, looped.buffer.duration - secondsBefore), "cut", looped),
      (error: unknown) => this.fail(`The music "${name}" did not load: ${message(error)}`),
    );
  }

  /** Debug: plays a group and ignores the scene changes of the game. */
  lock(group: string): void {
    this.play(group);
    this.locked = true;
  }

  state(): MusicState {
    const voice = this.voice;
    const looped = voice?.looped;
    let position: number | undefined;
    if (voice) {
      const played = Math.max(0, this.context.currentTime - voice.origin);
      if (!looped) position = played;
      else {
        const { duration } = looped.buffer;
        position = played < duration ? played : looped.loopStart + ((played - duration) % (duration - looped.loopStart));
      }
    }
    return {
      context: this.context.state,
      gain: this.master.gain.value,
      groups: [...this.groups.keys()].sort(),
      wanted: this.wanted,
      track: voice?.track.name,
      loopStart: looped?.loopStart,
      loopEnd: looped?.buffer.duration,
      position,
      error: this.lastError,
      transition: this.lastTransition,
      loads: [...this.loads],
    };
  }

  private fail(text: string): void {
    this.lastError = text;
    console.error(text);
    this.onError(text);
  }

  /** Starts a track as soon as it can play, then changes the voice to the looped buffer. */
  private begin(track: Track, transition: Transition, current: () => boolean): void {
    const entry = this.entry(track);
    const failed = (error: unknown) => {
      if (current()) this.fail(`The music "${track.name}" did not load: ${message(error)}`);
    };
    entry.playable.then((buffer) => {
      if (!current()) return;
      const voice = this.start(track, buffer, 0, transition);
      entry.looped.then((looped) => this.swap(voice, looped), failed);
    }, failed);
  }

  /** The entry of a track. Loads the track when it is not in memory. */
  private entry(track: Track): Entry {
    const known = this.entries.get(track.url);
    if (known) {
      // Most recently used goes last.
      this.entries.delete(track.url);
      this.entries.set(track.url, known);
      return known;
    }
    const decoded = this.decode(track);
    const looped = decoded.then((buffer) => this.loop(track, buffer));
    const entry: Entry = { track, playable: decoded, looped };
    this.entries.set(track.url, entry);
    looped.then(
      // The looped buffer also plays from the start. The decoded buffer can go.
      (result) => {
        if (this.entries.get(track.url) === entry) {
          this.entries.set(track.url, { track, playable: Promise.resolve(result.buffer), looped });
        }
      },
      () => this.entries.delete(track.url),
    );
    const playing = this.voice?.track.url;
    for (const url of this.entries.keys()) {
      if (this.entries.size <= KEEP_TRACKS) break;
      if (url !== track.url && url !== playing) this.entries.delete(url);
    }
    return entry;
  }

  private async decode(track: Track): Promise<AudioBuffer> {
    await picturesLoaded;
    const began = performance.now();
    const response = await fetch(track.url);
    if (!response.ok) throw new Error(`the server answered ${response.status}`);
    const data = await response.arrayBuffer();
    const fetched = performance.now();
    const buffer = await this.context.decodeAudioData(data);
    this.loads.push({
      track: track.name,
      requested: Math.round(began),
      fetch: Math.round(fetched - began),
      decode: Math.round(performance.now() - fetched),
    });
    return buffer;
  }

  private async loop(track: Track, decoded: AudioBuffer): Promise<Looped> {
    const began = performance.now();
    // The decoded buffer plays while the search runs. A playing buffer gives its sample arrays to the audio
    // engine (Firefox empties the arrays of getChannelData), so this code only copies with copyFromChannel.
    const loop = await this.findLoop(monoOf(decoded), decoded.sampleRate, manualLoops[track.name]);
    const buffer = this.context.createBuffer(decoded.numberOfChannels, loop.end, decoded.sampleRate);
    const channels = Array.from({ length: decoded.numberOfChannels }, (_, c) => {
      const channel = buffer.getChannelData(c);
      decoded.copyFromChannel(channel, c);
      return channel;
    });
    blendLoop(channels, loop);
    const load = this.loads.findLast((candidate) => candidate.track === track.name);
    if (load) Object.assign(load, { search: Math.round(performance.now() - began) });
    return { buffer, loopStart: loop.start / decoded.sampleRate, loop };
  }

  private findLoop(mono: Float32Array, sampleRate: number, manual?: LoopRequest["manual"]): Promise<LoopPoints> {
    const id = ++this.nextId;
    const request: LoopRequest = { id, mono, sampleRate, settings: musicData.loop, manual };
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage(request, [mono.buffer]);
    });
  }

  /** The next context time on a sample frame, at least `lead` seconds from now. */
  private frameTime(lead: number): number {
    const rate = this.context.sampleRate;
    return Math.ceil((this.context.currentTime + lead) * rate) / rate;
  }

  private start(track: Track, buffer: AudioBuffer, offset: number, transition: Transition, looped?: Looped): Voice {
    const { cut } = musicData.transitions;
    const now = this.frameTime(0);
    let begin = now;
    // The first track and a cut start with a short fade against a click only.
    let fade = musicData.startFadeSeconds;
    if (this.voice && transition === "cut") {
      this.fadeOut(cut.outSeconds);
      begin = this.frameTime(cut.outSeconds + cut.gapSeconds);
    } else if (this.voice) {
      this.fadeOut(musicData.fadeSeconds);
      fade = musicData.fadeSeconds;
    }
    this.lastTransition = transition;
    const source = this.source(buffer, looped);
    const gain = this.context.createGain();
    gain.gain.setValueAtTime(0, begin);
    gain.gain.linearRampToValueAtTime(1, begin + fade);
    source.connect(gain).connect(this.master);
    source.start(begin, offset);
    const voice: Voice = { track, source, gain, origin: begin - offset, begin, looped };
    this.voice = voice;
    return voice;
  }

  private source(buffer: AudioBuffer, looped?: Looped): AudioBufferSourceNode {
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    if (looped) {
      source.loop = true;
      source.loopStart = looped.loopStart;
      source.loopEnd = buffer.duration;
    }
    return source;
  }

  /** Changes a voice from the decoded track to the looped buffer, at the same sample. */
  private swap(voice: Voice, looped: Looped): void {
    if (voice.looped || this.voice !== voice) return;
    // Not before the voice begins: a cut starts the voice some time after now.
    const at = Math.max(this.frameTime(SWAP_LEAD_SECONDS), voice.begin);
    let position = Math.max(0, at - voice.origin);
    const { duration } = looped.buffer;
    // The buffers are equal up to the blend. Later (a very slow search), the voice jumps into the loop.
    if (position > duration - looped.loop.crossfade / looped.buffer.sampleRate) {
      position = looped.loopStart + ((position - looped.loopStart) % (duration - looped.loopStart));
    }
    const source = this.source(looped.buffer, looped);
    source.connect(voice.gain);
    source.start(at, position);
    voice.source.stop(at);
    voice.source = source;
    voice.looped = looped;
  }

  private fadeOut(fade: number): void {
    const voice = this.voice;
    if (!voice) return;
    this.voice = undefined;
    const now = this.context.currentTime;
    voice.gain.gain.cancelScheduledValues(now);
    voice.gain.gain.setValueAtTime(voice.gain.gain.value, now);
    voice.gain.gain.linearRampToValueAtTime(0, now + fade);
    voice.source.stop(now + fade);
  }
}

/** The mean of all channels, as a new array that the worker can take over. */
function monoOf(buffer: AudioBuffer): Float32Array {
  const mono = new Float32Array(buffer.length);
  const channel = new Float32Array(buffer.length);
  for (let c = 0; c < buffer.numberOfChannels; c += 1) {
    buffer.copyFromChannel(channel, c);
    for (let i = 0; i < mono.length; i += 1) mono[i]! += channel[i]! / buffer.numberOfChannels;
  }
  return mono;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
