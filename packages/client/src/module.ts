import { modules } from "@game/data/client/modules.ts";
import type { DirectionalLight, Fog, HemisphereLight, Object3D, PerspectiveCamera, Quaternion, Vector3 } from "three";
import type { BodyAct, GameEvent, Level, LevelBox, ObjectState, PlayerState, Pose, RemotePlayer, SceneRun, Vec3, WorldItem } from "@kit/sim";
import type { Music } from "./audio/music.ts";
import type { Heard, Sfx } from "./audio/sfx.ts";
import type { HeroLine } from "./audio/voiceLines.ts";
import type { Cue } from "./cinema/api.ts";
import type { RumbleEvent } from "./input/rumble.ts";
import type { GameSession } from "./net/gameSession.ts";
import type { EndView } from "./screens.ts";
import type { CompassPlace } from "./ui/compass.ts";
import type { Hud, Special } from "./ui/hud.ts";
import type { BailPose } from "./view/bail.ts";
import type { GameView, QualityTier } from "./view/gameView.ts";
import type { Stance } from "./view/firstPersonArms.ts";
import type { HoldData } from "./view/twoHandHold.ts";

/**
 * A client module shows what a rule module of the game does (`GameModule` in the sim), for example a train or a pet.
 * The engine knows no module by name. The list of the modules is `modules` in `game/client/modules.ts`. Each part of a
 * module is optional. A module imports the engine from "@kit/client/parts".
 */
export interface ClientModule {
  readonly name: string;
  /** The 3D things of the module, one for each `GameView`: the game, and each film. */
  view?(host: ViewHost): ViewPart;
  /** What the module does in the running game: prompts, buttons, sounds, the end of a mission. */
  play?(game: GameHost): PlayPart;
  /** What the module adds to the mini-map, the marks and the compass. Each match gets a new one. */
  guide?(): Guide;
  /** Places where no loose dirt lies, for example around a thing that a player takes (`view/groundDirt.ts`). */
  keepClear?(level: Level): readonly Vec3[];
  /** What the module shows in a film (`cinema/player.ts`). */
  film?(film: FilmHost): FilmPart;
  /** Things for the picture tool (`cinema/poster.ts`), from `extra` of a layer. Undefined: it is not for this module. */
  still?(extra: Readonly<Record<string, unknown>>): Object3D | undefined;
}

export interface ViewHost {
  /** Shows a message on the screen, for example for a model that did not load. */
  onError(message: string): void;
}

/** A level that starts to show. */
export interface LevelScene {
  readonly level: Level;
  /** The 3D group of the level. The engine removes it with all its children when another level shows. */
  readonly group: Object3D;
  /** A finished part of the level (`Level.parts`). `ready`: its model has loaded. */
  part(name: string): { readonly group: Object3D; readonly ready: boolean } | undefined;
}

export interface ViewFrame {
  readonly seconds: number;
  readonly camera: PerspectiveCamera;
  readonly quality: QualityTier;
  /** The fog of the scene. A module can change it. */
  readonly fog: Fog;
  /** The even light of the level (`light` in sky.json or look.json). A module can change it, for example for a power cut. A new level sets it again. */
  readonly light: { readonly ambient: HemisphereLight; readonly bounce: DirectionalLight; readonly sun: DirectionalLight; /** `artShare`: the strength of the lights of the art (`LIGHT_`), 1 is normal. */ readonly pool: { artShare: number } };
  /** The state of the objects of the level, from the last snapshot. */
  readonly objects: readonly ObjectState[] | undefined;
}

/** The 3D things of a module. */
export interface ViewPart {
  /** Things that stay in the scene with each level. */
  readonly root?: Object3D;
  /** The things in `root` are people or animals: they hide while the hero arrives at a mission. */
  readonly living?: boolean;
  /** The name of a sky (`sky.json`) for this level, in place of its own one. */
  sky?(level: Level): string | undefined;
  /** The module draws its own ground: these boxes of the level stay visible, and the grey floor goes. */
  greyBoxes?(level: Level): readonly LevelBox[] | undefined;
  /** The character of an actor of a level model. Undefined: the character that the model names. */
  actorCharacter?(level: Level, action: string, position: Vec3, character: string): string | undefined;
  /** A thing in the hands of the own player, in place of the weapon. It can also move the weapon away. */
  hands?(frame: HandsFrame): HeldThing | undefined;
  /** A thing in both hands of another player, in place of the weapon. Give each player an own object, and the same one in each frame. */
  carries?(player: RemotePlayer): CarriedThing | undefined;
  /** The look of an item of the world that the module owns (`WorldItem.kind`). */
  item?(item: WorldItem): ItemLook | undefined;
  /** The pose of a beaten person who leaves the place where he fell. */
  leave?(act: BodyAct): BailPose | undefined;
  /** A level starts to show. Add the things of the module to its group, and forget those of the last level. */
  showLevel?(scene: LevelScene): void;
  /** How far the camera sees in the shown level, in meters. Undefined: the draw distance of the picture quality. */
  viewDistance?(quality: QualityTier): number | undefined;
  /** One frame of the shown level, after the camera has its place. */
  update?(frame: ViewFrame): void;
  /** Moves the first-person camera of a living player, for example with a train. It must not turn the aim. */
  feel?(camera: PerspectiveCamera): void;
  /** The actors of the level react to a player at `target` (`GameView.catchActors`). */
  react?(target: Vector3): void;
  /** Places that sound like a big waterfall. */
  waterfalls?(): readonly Vector3[];
  /** More fields for `GameView.shownLevel`, for the tests. */
  status?(): object;
}

export interface HandsFrame {
  readonly player: PlayerState;
  readonly seconds: number;
  /** The weapon in camera space, with its kick, reload and lowered pose. */
  readonly gun: Object3D;
  /** The share of the way to the lowered weapon. */
  readonly rest: number;
  /** The sway of the walk, in meters. */
  readonly sway: { readonly x: number; readonly y: number };
  /** The hand of a headset holds the things. The engine puts the origin of the thing (the grip of the right hand) into it, so a pose or a move in camera space has no effect. */
  readonly inHand: boolean;
}

/** A thing in the hands of the own player, in camera space. */
export interface HeldThing {
  readonly object: Object3D;
  /** The place of the left hand, in the space of the object. */
  readonly leftGrip: Vector3;
  readonly stance: Stance;
  /**
   * Only in a headset: the thing and the hand are this far from the real hand, along its axes (x right, y up, -z forward).
   * For a short move, for example from the belt into the hand.
   */
  readonly away?: { readonly position: Vector3; readonly turn: Quaternion };
  /** The thing and the arms do not show, for example because it is in front of the eye. */
  readonly hidden?: boolean;
}

/** A thing in both hands of another player. */
export interface CarriedThing {
  /** The origin is the grip of the right hand, -z points forward. */
  readonly object: Object3D;
  /** The place before the body and the grips of both hands, as `thirdPerson.holds` in look.json. It needs `socket` and `leftHand`. */
  readonly hold: HoldData;
  /**
   * A thing on the back, for example a backpack. The engine calls it once when the thing shows, and hangs the answer on the
   * chest. `torso`: the points of the torso in the rest pose, in meters from the chest bone (x right, y up, -z forward). The thing has the same space.
   * A mesh in it with `userData.soft`, for example a strap, bends with the body (`view/torsoPoints.ts`).
   */
  readonly back?: (torso: readonly Vector3[]) => Object3D;
}

export interface ItemLook {
  /** It stands at the place of the item. */
  readonly root: Object3D;
  update?(own: PlayerState): void;
  /** More fields for the tests. */
  state?(): object;
}

/** What a mission sends to the end screen. */
export interface Finish {
  /** The picture of the last moment. */
  readonly photo: HTMLCanvasElement;
  /** The player who finished the mission. Undefined: the hero of the game. */
  readonly photographer?: string;
}

/** The running game, for a module. */
export interface GameHost {
  readonly view: GameView;
  readonly hud: Hud;
  readonly sfx: Sfx;
  readonly music: Music;
  readonly end: EndView;
  /** The debug launch flags of the address. */
  readonly params: URLSearchParams;
  session(): GameSession | undefined;
  /** The other players of this frame. */
  others(): readonly RemotePlayer[];
  /** The view direction of the own player, in radians. */
  look(): Look;
  /** The match has the goals of a mission (`mission` in modes.json). */
  mission(): boolean;
  /** A menu covers the game, so the world is silent. */
  covered(): boolean;
  /** The time and the enemies of the won mission, or undefined before the win. */
  won(): Extract<GameEvent, { type: "won" }> | undefined;
  /** How the own player hears a place: the volume and the direction. */
  heard(place: { readonly x: number; readonly y: number; readonly z: number }): Heard;
  /** The own hero says a line (`voices` in sfx.json). */
  say(line: HeroLine): void;
  rumble(event: RumbleEvent): void;
  /** Plays a camera moment of view/moments.json. */
  moment(name: string): void;
  /** Shows the end screen with the result of the mission. */
  finish(finish: Finish): void;
  onError(message: string): void;
}

export interface Look {
  readonly yaw: number;
  readonly pitch: number;
}

export interface PlayFrame {
  readonly seconds: number;
  /** The level with its moving things at their places. */
  readonly level: Level;
  readonly own: PlayerState;
  readonly look: Look;
  /** The player controls the hero now: no menu, no loading screen, no ending. */
  readonly playing: boolean;
  /** The share of the time between two ticks. */
  readonly fraction: number;
}

export interface Prompt {
  /** What the interact button does now. */
  readonly offer?: string;
  /** The offer comes before each other one, as in the rule module. */
  readonly first?: boolean;
  /** A line without a button. It shows only when nothing else has a line. */
  readonly note?: string;
}

/** What a module does in the running game. */
export interface PlayPart {
  /** An event of the match. `true`: it belongs to this module, and the engine does nothing with it. */
  event?(event: GameEvent): boolean;
  /**
   * The module plays the end of the mission: the player does not move, and there is no pause sheet. "frozen": the
   * picture stands still, and the end screen comes. `clear` ends it.
   */
  readonly ending?: "plays" | "frozen" | undefined;
  /** The match is over, or a new one starts. */
  clear?(): void;
  /** Runs before the camera gets its place. It can turn the look. */
  beforeView?(frame: PlayFrame): Look | undefined;
  /** Runs after the camera and the people have their places. */
  update?(frame: PlayFrame): void;
  /** Runs after the picture of the frame is drawn. */
  afterRender?(frame: PlayFrame): void;
  /** The sounds of the module. `audible`: no menu covers the game. */
  sounds?(audible: boolean): void;
  /** Only while the player controls a living hero. */
  prompt?(frame: PlayFrame): Prompt | undefined;
  /** The objective line. It comes before the goals of the level. */
  objective?(frame: PlayFrame): { readonly text: string; readonly won: boolean } | undefined;
  /** True: something else comes before the goal now. A team match does not send its players to the goal. */
  holdsGoal?(own: PlayerState): boolean;
  /** The special button (`special` in the input) while the hero can fight. */
  special?(own: PlayerState): Special | undefined;
  /** More fields for `gameDebug`, for the tests. */
  probe?(): object;
}

export interface GuideView {
  readonly level: Level;
  readonly own: PlayerState;
  readonly yaw: number;
  readonly objects: readonly ObjectState[] | undefined;
  readonly guardsLeft: number;
  /** Tells if a place is inside the mini-map now. */
  onMap(place: { readonly x: number; readonly z: number }): boolean;
  readonly seconds: number;
}

/** The canvas of the mini-map at the place of a sign. */
export interface MapPen {
  readonly context: CanvasRenderingContext2D;
  readonly x: number;
  readonly y: number;
  /** The size of a mark, in pixels. */
  readonly size: number;
  /** A color of the map: "line", "goal", "guard" or "own". */
  color(name: string): string;
  /** Fills a path with a color and gives it the outline of the map. */
  shape(color: string, draw: () => void): void;
}

/** A sign on the mini-map. Outside the map, it shows at the border. */
export interface MapSign {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  draw(pen: MapPen): void;
}

export interface GuideNote {
  readonly signs?: readonly MapSign[];
  /** Marks over places in the 3D view. `kind`: the style (`.guard-mark[data-kind]`). */
  readonly marks?: readonly { readonly kind: string; readonly x: number; readonly y: number; readonly z: number }[];
  /** The player goes to another place first, so the cross of the goal hides. */
  readonly hideGoal?: boolean;
  readonly compass?: CompassPlace;
  /** This text stands under the mini-map, in place of the number of guards. */
  readonly count?: string;
  /** More fields for `GuardFinder.state`, for the tests. */
  readonly state?: object;
}

/** Runs in each frame with a mini-map. */
export type Guide = (view: GuideView) => GuideNote;

/** A film that plays a scene of the sim. */
export interface FilmHost {
  readonly view: GameView;
  readonly run: SceneRun;
  /** The person whose eyes the camera has. */
  readonly viewer: number | undefined;
  /** The HUD of the game shows over the picture. */
  readonly hud: { flash(): void } | undefined;
  /** A person as this frame shows it. */
  person(id: number): PlayerState;
  /** A sound for the audio mix. */
  cue(kind: Cue["kind"], id: number, at: Vector3): void;
}

/** What a module shows in a film. The picture lies between two ticks, so slow motion is smooth. */
export interface FilmPart {
  /** Loads the models that the scene can need. */
  load?(): void;
  /** A tick of the scene is over. */
  remember?(): void;
  /** The picture lies at this share between the last two ticks. */
  blend?(part: number): void;
  /** The time of the scene goes on. It runs before the events of this time. */
  pass?(seconds: number): void;
  event?(event: GameEvent): boolean;
  /** Runs before the first-person weapon gets its place. Gives 0 to 1: how far the thing in the hands goes to the middle. */
  hands?(): number | undefined;
  draw?(seconds: number): void;
  special?(own: PlayerState): Special | undefined;
  /** The place of a moving thing that carries the camera (`wagon` in the scene file). */
  carrier?(index: number): Pose | undefined;
}

export const clientModules = modules;
