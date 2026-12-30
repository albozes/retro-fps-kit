import { modules as gameModules } from "@game/data/rules/index.ts";
import type { BotWorld } from "./bot.ts";
import type { HitZone } from "./catalog.ts";
import type { Pose } from "./frames.ts";
import type { Target } from "./hitTest.ts";
import type { Level, LevelEnemy } from "./level.ts";
import type { MatchFlags } from "./matchHost.ts";
import type { Vec3 } from "./math.ts";
import type { ModeRules } from "./modes.ts";
import type { LevelNpc } from "./npcs.ts";
import type { LevelObject, ObjectState } from "./objects.ts";
import type { ItemRule, ItemUser, WorldItem } from "./pickups.ts";
import type { PlayerInput, PlayerState } from "./player.ts";
import type { SceneActor, SceneData } from "./scene.ts";
import type { GameEvent, HitSource, Seat, SimulationOptions } from "./simulation.ts";

/**
 * A rule module adds rules of one game to the engine, for example a train or a pet. The engine knows no module by
 * name. The list of the modules is `modules` in `game/rules/index.ts`. Each part of a module is optional.
 *
 * A module adds its own fields to the engine types with `declare module "@kit/sim"`: `ModuleState` (sent to the
 * client), `ModuleEvents`, `Level`, `LevelEnemy`, `SimulationOptions`, `ModeRules`, `MatchFlags`, `PlayerState`.
 */
export interface GameModule {
  readonly name: string;
  /** Checks the fields that the module adds to a level file. `fail` stops the game with the level id in the message. */
  checkLevel?(level: Level, fail: (problem: string) => never): void;
  /** Objects that the module makes from its own level fields (`objects.ts`). */
  objects?(level: Level): readonly LevelObject[];
  /** Reads its own debug launch flags from the address of the page, for example `?ride=go`. A wrong value does not count. */
  flags?(read: (name: string) => string | undefined): MatchFlags;
  /** The options of a match, from the rules of its mode and its launch flags. */
  options?(rules: ModeRules, flags: MatchFlags): Partial<SimulationOptions>;
  /** Tells if the module moves this enemy itself. Such an enemy gets no fighting style from its post. */
  movesEnemy?(enemy: LevelEnemy): boolean;
  /** The same for a film scene (`scene.ts`): the check, the options, and the moving thing on which an actor starts. */
  checkScene?(scene: SceneData, level: Level, fail: (problem: string) => never): void;
  sceneOptions?(scene: SceneData): Partial<SimulationOptions>;
  sceneFrame?(actor: SceneActor, scene: SceneData, level: Level): Pose | undefined;

  // The client asks these too, for its prediction and its prompts. They depend only on the level and the player.
  /** People who do not fight (`npcs.ts`), for a player with this character. */
  npcs?(level: Level, character: string): readonly LevelNpc[];
  /** A rule for an item in reach, in place of the rule of the engine. Undefined: the engine decides. */
  itemRule?(item: WorldItem, player: ItemUser): ItemRule | undefined;

  /** Starts the module for one match. Undefined: the module has nothing to do in this match. */
  start(match: Match): ModuleRun | undefined;
}

/** The fields that the modules add to each snapshot. Empty in the engine. */
export interface ModuleState {}

/** The events of the modules, by type. Empty in the engine. */
export interface ModuleEvents {}

/** The item kinds of the modules, each with what `interact` does at it. Empty in the engine. */
export interface ModuleItems {}

/** A thing that moves and takes the bodies on it along. Its module moves the bodies. The engine keeps places in its frame. */
export interface Carrier {
  pose(): Pose;
  carries(body: { readonly x: number; readonly y: number; readonly z: number }): boolean;
}

/** A place in the level, or in the frame of `carrier`. */
export interface SpawnPlace {
  readonly position: Vec3;
  readonly yaw: number;
  readonly carrier?: Carrier;
}

/** A place that a module remembers and that a moving thing takes along. */
export interface LoosePlace {
  x: number;
  y: number;
  z: number;
  yaw?: number;
}

/** What a module sees of a running match, and what it can do in it. */
export interface Match {
  /** The level file, without the changes of the modules and without the objects (`objects.ts`). */
  readonly base: Level;
  /** The level of now, with the view of each module that started before. */
  readonly level: Level;
  readonly options: SimulationOptions;
  readonly tick: number;
  /** How many ticks a shot can go back in time (`past` in `ModuleRun`). */
  readonly rewindTicks: number;
  readonly seats: ReadonlyMap<number, Seat>;
  readonly items: readonly WorldItem[];
  readonly world: BotWorld;
  /** The state of the objects of the level, in the order of `levelObjects`. */
  readonly objects: readonly ObjectState[];
  /** The mission is won. */
  readonly won: boolean;
  /** This player wins the mission, by a goal that only the module knows. */
  win(player: number): void;
  emit(event: GameEvent): void;
  /** Puts one more enemy into the running match, for example a second wave. It gives its id. Its `position` must be free floor. */
  add(enemy: LevelEnemy): number;
  /** Takes a seat out of the match. */
  remove(id: number): void;
  /** Puts a body at a place and stops it. */
  hold(state: PlayerState, place: Vec3): void;
  /** The place where a dead body lies: not in a wall and not in another body. */
  lyingPlace(state: PlayerState): { x: number; z: number; yaw: number };
  /** Team: a free place beside a living teammate. */
  besideTeam(id: number): { readonly position: Vec3; readonly yaw: number } | undefined;
  /** Takes health from a player, with all rules of a hit. It gives the damage. */
  hurt(attacker: PlayerState, victim: PlayerState, zone: HitZone, damage: number, point: Vec3, by: HitSource): number;
  /** The places that all modules remember (`ModuleRun.places`). */
  places(): LoosePlace[];
}

/** A module in one match. The engine calls the parts in the order of the list of the modules. */
export interface ModuleRun {
  /** The level with the changes of the module, for example the boxes of a train. The walk grid does not use it. */
  readonly level?: Level;

  // One tick.
  /** Before the players and the guards act. */
  beforePlayers?(): void;
  /** One input of a player. A button that is down stays down: a module that needs a new press must remember it. */
  input?(seat: Seat, input: PlayerInput): void;
  /** A new press of the interact button, after the objects and before the items. True: the module used it. */
  interact?(state: PlayerState): boolean;
  /** A player uses an item of a kind of the module (`ModuleItems`). */
  useItem?(state: PlayerState, item: WorldItem): void;
  /** After all bodies moved. */
  afterPlayers?(): void;
  /** After a hit took health. */
  hit?(attacker: Seat, victim: PlayerState, damage: number, by: HitSource): void;

  // Players come, and the mission starts again.
  /** Before a player joins. */
  beforeJoin?(): void;
  joined?(seat: Seat): void;
  /** A new mission starts from zero. */
  reset?(): void;
  /** A checkpoint restart: before and after the living guards go back to their posts. */
  restart?(): void;
  restarted?(): void;

  // Questions of the engine.
  /** The items that the module puts into the level at the start of each mission. */
  items?(): readonly Omit<WorldItem, "id">[];
  /** The moving thing under a body. */
  carrier?(body: { readonly x: number; readonly y: number; readonly z: number }): Carrier | undefined;
  /** True: the clean-up phase waits (`CleanupRules`): no guard starts to hunt, and no guard has a mark. */
  pausesCleanup?(): boolean;
  /** False: this calm place is no checkpoint. */
  safe?(state: PlayerState): boolean;
  /** Where a player without a checkpoint comes back. Undefined: at a spawn point. */
  spawnPlace?(): SpawnPlace | undefined;
  /** Team: a player comes back beside this teammate before all others. */
  prefersMate?(state: PlayerState): boolean;
  /** A body at a past tick, moved to where it is now relative to its moving thing. A shot of a slow connection needs it. */
  past?(body: Target, tick: number): Target;
  /** Where the weapon of a guard falls. Undefined: at its feet. */
  dropPlace?(victim: PlayerState): Vec3 | undefined;
  /** True: the limit of the hunters of one player does not stop this guard. */
  huntsFreely?(id: number): boolean;
  /** The places that this module remembers. A moving thing of another module takes them along. */
  places?(): readonly LoosePlace[];

  // For the client.
  /** The fields for the snapshot. The match host copies them. */
  state?(): ModuleState;
  /** The move that a body shows now, in place of its normal animation. */
  act?(id: number): BodyAct | undefined;
  /** The enemies that left the match alive, for the results. */
  gotAway?(): number | undefined;
}

/** A move that a body shows. The client plays the clip of `name`. */
export interface BodyAct {
  readonly name: string;
  /** Usually the seconds since the move started. */
  readonly time: number;
  /** The yaw of the body in the act (world), when the act needs a facing. The aim of the guard does not change. */
  readonly face?: number;
}

export type ModuleEvent = ModuleEvents[keyof ModuleEvents];

/** The rule modules of the game. */
export const modules = (): readonly GameModule[] => gameModules();

/** The first answer that is not undefined. */
export function firstOf<T, R>(list: readonly T[], ask: (one: T) => R | undefined): R | undefined {
  for (const one of list) {
    const answer = ask(one);
    if (answer !== undefined) return answer;
  }
  return undefined;
}
