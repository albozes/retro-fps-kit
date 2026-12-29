import { soundLoops as loopPoints, sounds } from "@game/data/files.ts";
import acoustics from "../data/acoustics.json" with { type: "json" };
import sfxData from "@game/data/view/sfx.json" with { type: "json" };
import spatial from "../data/spatial.json" with { type: "json" };
import { REVERBS, impulseResponse } from "./acoustics.ts";
import { picturesLoaded } from "./afterPictures.ts";
import type { ReverbName, RoomMix } from "./acoustics.ts";
import type { StepSink } from "./footsteps.ts";
import { pickNext } from "./sfxRules.ts";
import type { PlacedSound, SfxState } from "./sfxState.ts";
import { directionOf } from "./spatial.ts";
import type { Listener, Place } from "./spatial.ts";
import { groupTracks } from "./tracks.ts";
import type { Track } from "./tracks.ts";
import { keepRunning } from "./unlock.ts";
import type { Voice } from "./voiceLines.ts";


/** `charge` and `burst`: only for a weapon that charges, or whose shot bursts. */
export type WeaponSound = "shot" | "reload" | "charge" | "burst";

/** The sound of a tool while it works on an object. It comes again after `everySeconds`. */
interface WorkSound {
  readonly group: string;
  readonly everySeconds: number;
  readonly volume: number;
}
const weaponSounds: Readonly<Record<string, { readonly [sound in WeaponSound]?: string } & { readonly work?: WorkSound }>> = sfxData.weapons;
/** A browser under test automation is silent (see music.ts). The clips still load and play. */
const SILENT = navigator.webdriver === true;
/** How fast the sound of a tool ends when the player lets go. */
const WORK_FADE_SECONDS = 0.1;
/** Number of played clips that the debug state keeps. */
const HISTORY = 50;

/** The sound of another player: its volume (0 to 1, from the distance) and its place. */
export interface Heard extends Place {
  readonly volume: number;
}

/** A sound that plays now at a place in the level. */
interface LiveSound {
  place: Place;
  readonly panner: StereoPannerNode;
  readonly filter: BiquadFilterNode;
}

/** A loop of the world that runs now. */
interface LiveLoop {
  readonly source: AudioBufferSourceNode;
  readonly gain: GainNode;
  readonly live: LiveSound;
}

/** The controls that sound. */
const CONTROLS = "button, select, input[type=checkbox], input[type=range]";

/**
 * Plays the sound effects: menus, the front screens, the start sound, the weapons, the footsteps and the mission photo.
 * The sounds of the game world go through the world bus. It sends them to the reverbs of the room.
 */
export class Sfx implements StepSink {
  private readonly context = new AudioContext();
  private readonly master = this.context.createGain();
  private readonly world = this.context.createGain();
  private readonly sends = new Map<ReverbName, GainNode>();
  private room: RoomMix = { outdoor: 0, room: 0, hall: 0 };
  private readonly groups = groupTracks(sounds);
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly last = new Map<string, string>();
  private readonly played: string[] = [];
  private readonly placed: PlacedSound[] = [];
  private readonly live = new Set<LiveSound>();
  private readonly loops = new Map<string, LiveLoop>();
  /** The last voice line of each speaker. */
  private readonly speaking = new Map<number, GainNode>();
  private listener: Listener = { x: 0, z: 0, yaw: 0 };
  private lastHitConfirm = -Infinity;
  /** The work sound that plays, and the time of the next one. */
  private working: { readonly gain: GainNode | undefined; readonly next: number } | undefined;
  private worldLoads = false;
  private readonly onError: (message: string) => void;

  constructor(volume: number, onError: (message: string) => void) {
    this.onError = onError;
    this.master.connect(this.context.destination);
    this.master.gain.value = SILENT ? 0 : volume * volume;
    this.world.connect(this.master);
    for (const name of REVERBS) {
      const send = this.context.createGain();
      send.gain.value = 0;
      const reverb = this.context.createConvolver();
      const [left, right] = impulseResponse(name, this.context.sampleRate, Math.random);
      const buffer = this.context.createBuffer(2, left.length, this.context.sampleRate);
      buffer.copyToChannel(left, 0);
      buffer.copyToChannel(right, 1);
      reverb.buffer = buffer;
      this.world.connect(send).connect(reverb).connect(this.master);
      this.sends.set(name, send);
    }
    this.loadClips(true);
    // Browsers start audio only after a click or a key press.
    const unlock = keepRunning(this.context);
    // Each button clicks, also when the controller selects it. `data-sound="none"` marks a button with its own sound.
    document.addEventListener(
      "click",
      (event) => {
        const control = (event.target as Element).closest("button, select, input[type=checkbox]");
        if (!control || control.getAttribute("data-sound") === "none") return;
        unlock();
        this.play(sfxData.click, sfxData.volumes.click);
      },
      { capture: true },
    );
    this.listenForHover();
    // A hidden page draws no frames, so nobody else stops the loops.
    document.addEventListener("visibilitychange", () => document.hidden && this.stopLoops());
  }

  /** Loads the sounds of the game world. The menus do not need them, so they do not load on the title screen. */
  loadWorld(): void {
    if (this.worldLoads) return;
    this.worldLoads = true;
    this.loadClips(false);
  }

  /** The clips of the menus have names that start with `ui-` (folder `assets/sounds/ui/`). */
  private loadClips(menu: boolean): void {
    for (const clip of [...this.groups.values()].flat()) if (clip.name.startsWith("ui-") === menu) void this.load(clip);
  }

  /** The pointer or the focus moved to a control. */
  hover(): void {
    this.play(sfxData.hover, sfxData.volumes.hover);
  }

  /** A page of the front screens turns. */
  page(): void {
    this.play(sfxData.page, sfxData.volumes.page);
  }

  /** Something was saved. It starts a moment later, so the click of the button stays clear. */
  confirm(): void {
    this.play(sfxData.confirm, sfxData.volumes.confirm, sfxData.confirmDelaySeconds);
  }

  /** 0 to 1. The gain is the square, so the slider sounds even. */
  set volume(volume: number) {
    this.master.gain.setTargetAtTime(SILENT ? 0 : volume * volume, this.context.currentTime, 0.05);
  }

  start(): void {
    this.play(sfxData.start, sfxData.volumes.start);
  }

  /** The place and the view of the own player. The sounds that play now follow a turn of the view. */
  listen({ x, z, yaw }: Listener): void {
    this.listener = { x, z, yaw };
    for (const sound of this.live) {
      const { pan, lowpassHz } = directionOf(this.listener, sound.place);
      sound.panner.pan.setTargetAtTime(pan, this.context.currentTime, spatial.turnSeconds);
      sound.filter.frequency.setTargetAtTime(lowpassHz, this.context.currentTime, spatial.turnSeconds);
    }
  }

  /** A weapon without its own sounds uses the default sounds. `from` is another player. Without it, the own weapon sounds. */
  weapon(sound: WeaponSound, weapon: string, from?: Heard): void {
    const group = weaponSounds[weapon]?.[sound] ?? weaponSounds.default?.[sound];
    if (group === undefined) throw new Error(`The weapon "${weapon}" has no sound "${sound}" in sfx.json.`);
    this.play(group, sfxData.volumes[sound] * (from?.volume ?? 1), 0, this.world, 1, from);
  }

  /** Call it in each frame: the tool that works now, or undefined. The sound stops with the work. */
  work(weapon: string | undefined): void {
    const sound = weapon === undefined ? undefined : weaponSounds[weapon]?.work;
    const now = this.context.currentTime;
    if (!sound) {
      this.working?.gain?.gain.setTargetAtTime(0, now, WORK_FADE_SECONDS / 3);
      this.working = undefined;
    } else if (!this.working || now >= this.working.next) this.working = { gain: this.play(sound.group, sound.volume, 0, this.world), next: now + sound.everySeconds };
  }

  /** A melee swing or its hit on a body. `from` is another player. */
  melee(sound: "swing" | "hit", from?: Heard): void {
    this.play(sfxData.melee[sound], sfxData.volumes.melee * (from?.volume ?? 1), 0, this.world, 1, from);
  }

  /** An own shot hit a player. A fast weapon gives at most one tick in `minSeconds`. */
  hitConfirm(): void {
    const { group, standIn, minSeconds } = sfxData.hitConfirm;
    if (this.context.currentTime - this.lastHitConfirm < minSeconds) return;
    this.lastHitConfirm = this.context.currentTime;
    this.play(this.groups.has(group) ? group : standIn, sfxData.volumes.hitConfirm);
  }

  /** A sound of a module in the world, by the name of its group (`sfx.json`). `from`: its place. Without it, it sounds at the player. */
  cue(group: string, volume: number, from?: Heard, delaySeconds = 0): void {
    this.play(group, volume * (from?.volume ?? 1), delaySeconds, this.world, 1, from);
  }

  /** The hero drives to the mission. Gives a function that fades the sound out. */
  car(): () => void {
    const sound = this.play(sfxData.car.group, sfxData.volumes.car, 0, this.world);
    return () => sound?.gain.setTargetAtTime(0, this.context.currentTime, sfxData.car.fadeSeconds / 3);
  }

  /** A player takes a weapon. `from` is another player. */
  pickup(from?: Heard): void {
    this.play(sfxData.pickup, sfxData.volumes.pickup * (from?.volume ?? 1), 0, this.world, 1, from);
  }

  /** The lucky crate opens and shuffles its weapons. */
  crateOpen(from: Heard): void {
    this.play(sfxData.crateOpen, sfxData.volumes.crate * from.volume, 0, this.world, 1, from);
  }

  /** Sets a loop of the world for this frame. It starts at the first volume above 0 and ends at 0. */
  loop(group: string, volume: number, at: Place): void {
    const running = this.loops.get(group);
    if (volume <= 0) {
      if (running) this.endLoop(group, running);
      return;
    }
    const smooth = sfxData.loops.fadeSeconds / 3;
    if (running) {
      running.live.place = { x: at.x, z: at.z };
      running.gain.gain.setTargetAtTime(volume, this.context.currentTime, smooth);
      return;
    }
    const clip = this.groups.get(group)?.[0];
    const points = clip && (loopPoints.loops as Record<string, { start: number; seconds: number } | undefined>)[clip.name];
    if (!clip || !points) return this.onError(`No loop "${group}". Add it to the table of sounds (skills/make-sound) with "loop": true.`);
    const buffer = this.buffers.get(clip.name);
    // It starts in a later frame, when the clip is there.
    if (!buffer) return;
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.loopStart = points.start;
    source.loopEnd = points.start + points.seconds;
    const gain = this.context.createGain();
    gain.gain.value = 0;
    gain.gain.setTargetAtTime(volume, this.context.currentTime, smooth);
    source.connect(gain);
    const live = this.direct(clip.name, gain, source, this.world, at);
    source.start(0, points.start);
    this.loops.set(group, { source, gain, live });
  }

  /** The loops fade out: a menu or the results cover the game. */
  stopLoops(): void {
    for (const [group, running] of this.loops) this.endLoop(group, running);
  }

  private endLoop(group: string, { source, gain }: LiveLoop): void {
    this.loops.delete(group);
    gain.gain.setTargetAtTime(0, this.context.currentTime, sfxData.loops.fadeSeconds / 3);
    source.stop(this.context.currentTime + sfxData.loops.fadeSeconds * 2);
  }

  /** The end screen opens with its picture. */
  print(): void {
    this.play(sfxData.print, sfxData.volumes.print);
  }

  /**
   * A voice line in the world (`voiceLines.ts`). `from` is another speaker. Without it, the own character speaks.
   * A speaker has one mouth: a new line ends the line before it, also one that still waits for its delay.
   */
  voice({ groups, speaker, delaySeconds, volume }: Voice, from?: Heard): void {
    const before = this.speaking.get(speaker);
    const line = this.play(groups, sfxData.volumes.voice * volume * (from?.volume ?? 1), delaySeconds, this.world, 1, from);
    if (!line) return;
    before?.gain.setTargetAtTime(0, this.context.currentTime, 0.02);
    this.speaking.set(speaker, line);
  }

  /** No line goes on into another match. */
  stopVoices(): void {
    for (const line of this.speaking.values()) line.gain.setTargetAtTime(0, this.context.currentTime, 0.02);
    this.speaking.clear();
  }

  /** One footstep. The footstep engine (footsteps.ts) gives the volume, the rate, the delay and the place. */
  step(group: string, volume: number, rate: number, delaySeconds: number, at?: Place): void {
    this.play(group, sfxData.volumes.step * volume, delaySeconds, this.world, rate, at);
  }

  /** The reverb levels of the room around the listener. They change smoothly. */
  setRoom(mix: RoomMix): void {
    this.room = mix;
    for (const name of REVERBS) {
      this.sends.get(name)!.gain.setTargetAtTime(mix[name], this.context.currentTime, acoustics.smoothSeconds / 3);
    }
  }

  state(): SfxState {
    return {
      context: this.context.state,
      gain: this.master.gain.value,
      loaded: this.buffers.size,
      played: [...this.played],
      placed: [...this.placed],
      room: this.room,
      loops: [...this.loops.keys()],
    };
  }

  /**
   * Only a real move of the pointer counts: a new screen under a still pointer is silent.
   * The focus sounds after Tab. The front screens report their own moves (keys and controller).
   */
  private listenForHover(): void {
    let under: Element | null = null;
    document.addEventListener("pointermove", (event) => {
      const control = (event.target as Element).closest(CONTROLS);
      if (control === under) return;
      under = control;
      if (control && !control.matches(":disabled")) this.hover();
    });
    let tabbed = false;
    window.addEventListener("keydown", (event) => (tabbed = event.key === "Tab"), { capture: true });
    document.addEventListener("focusin", () => {
      if (tabbed) this.hover();
      tabbed = false;
    });
  }

  /**
   * Connects a sound to the left or right of the listener. The clips are mono: the panner gives each ear 0.71 of a
   * sound in the middle, so the gain makes it as loud as a sound without a place.
   */
  private direct(name: string, sound: AudioNode, source: AudioBufferSourceNode, out: AudioNode, at: Place): LiveSound {
    const { pan, lowpassHz } = directionOf(this.listener, at);
    const filter = this.context.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = lowpassHz;
    const panner = this.context.createStereoPanner();
    panner.pan.value = pan;
    const level = this.context.createGain();
    level.gain.value = Math.SQRT2;
    sound.connect(filter).connect(panner).connect(level).connect(out);
    const live: LiveSound = { place: { x: at.x, z: at.z }, panner, filter };
    this.live.add(live);
    source.addEventListener("ended", () => this.live.delete(live));
    this.placed.push({ name, pan, lowpassHz });
    if (this.placed.length > HISTORY) this.placed.shift();
    return live;
  }

  /** Picks a clip of the group, or of all groups of a list. Gives the gain of the sound, or undefined when it does not play. `at` is the place of the sound in the level. Without it, the sound comes from the middle. */
  private play(from: string | readonly string[], volume: number, delaySeconds = 0, out: AudioNode = this.master, rate = 1, at?: Place): GainNode | undefined {
    const names = typeof from === "string" ? [from] : from;
    const group = names.join(" ");
    const clips = names.flatMap((name) => this.groups.get(name) ?? []);
    if (clips.length === 0) {
      // A game without any sound file is silent.
      if (this.groups.size === 0) return undefined;
      // A sound without a file yet is silent without a message.
      if ((sfxData.pending.groups as readonly string[]).includes(group)) return undefined;
      this.onError(`No sound for "${group}". Add it to the table of sounds (skills/make-sound).`);
      return undefined;
    }
    const clip = pickNext(clips, this.last.get(group), Math.random);
    const buffer = this.buffers.get(clip.name);
    // A clip that still loads does not play late.
    if (!buffer) return undefined;
    this.last.set(group, clip.name);
    this.played.push(clip.name);
    if (this.played.length > HISTORY) this.played.shift();
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    const gain = this.context.createGain();
    gain.gain.value = volume;
    source.connect(gain);
    if (at) this.direct(clip.name, gain, source, out, at);
    else gain.connect(out);
    source.start(this.context.currentTime + delaySeconds);
    return gain;
  }

  private async load(clip: Track): Promise<void> {
    await picturesLoaded;
    try {
      const response = await fetch(clip.url);
      if (!response.ok) throw new Error(`the server answered ${response.status}`);
      this.buffers.set(clip.name, await this.context.decodeAudioData(await response.arrayBuffer()));
    } catch (error) {
      this.onError(`The sound "${clip.name}" did not load: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
