import { botTuning, canSee, createBotBrain, nearNode } from "./bot.ts";
import type { BotTuning } from "./bot.ts";
import type { BotBrain, BotWorld, GuardRemark, HuntRoute } from "./bot.ts";
import { DEFAULT_CHARACTER, damageFor, getCharacter, getWeapon, inSwing, isBehind, isEmptyHands, guardCharacter, meleeTuning } from "./catalog.ts";
import type { CharacterData } from "./catalog.ts";
import type { HitZone, WeaponData } from "./catalog.ts";
import botData from "@game/data/bots.json" with { type: "json" };
import movementTuning from "@game/data/movement.json" with { type: "json" };
import tuning from "@game/data/world.json" with { type: "json" };
import { TICK_SECONDS, secondsToTicks } from "./fixedClock.ts";
import { aimsAtTarget, raycastTargets } from "./hitTest.ts";
import type { Target } from "./hitTest.ts";
import { raycastLevel } from "./level.ts";
import type { Level, LevelEnemy } from "./level.ts";
import { addScaled, approach, clamp, directionFrom, hash01, wrapAngle } from "./math.ts";
import type { Vec3 } from "./math.ts";
import { inside, nextGoal } from "./goals.ts";
import { toLocal, toWorld } from "./frames.ts";
import { firstOf, modules } from "./module.ts";
import type { BodyAct, Carrier, Match, ModuleEvent, ModuleRun, ModuleState, SpawnPlace } from "./module.ts";
import { crateWeapon, itemInReach, ammoInTouch, canKeep, levelItems, pickups, restoreInTouch, restoreItem, roundsIn, supplyToUse } from "./pickups.ts";
import type { WorldItem } from "./pickups.ts";
import type { CarriedTool } from "./tools.ts";
import type { CleanupRules, Regeneration, TeamRules } from "./modes.ts";
import { buildNavGrid } from "./navGrid.ts";
import { rankHealth, rankTuning } from "./rank.ts";
import { guardStyles, styleTuning } from "./botStyles.ts";
import type { NavGrid } from "./navGrid.ts";
import { shotAtNpc } from "./npcs.ts";
import { AUTO, doneKey, levelObjects, newObjects, objectInAim, objectInReach, objectKind, objectLevel, objectReady, solidObjects, workOn } from "./objects.ts";
import type { ObjectState } from "./objects.ts";
import { bodyHeight, clearOfWalls, hasRoom, moveBody } from "./movement.ts";
import { aimAngles, aimOrigin, eyeHeight, eyePosition, shotDirection, splashing, stamping, stepPlayer } from "./player.ts";
import type { AimTest, PlayerInput, PlayerState } from "./player.ts";
import { DEFAULT_CARRY, MAX_SLOTS, addAmmo, ammoKind, refillReserves, fullTool, hasFreeSlot, holdTool, reserveOf, selectTool } from "./tools.ts";
import type { CleanupState } from "./protocol.ts";

export type GameEvent =
  /** The events of the rule modules (`module.ts`). */
  | ModuleEvent
  | { readonly type: "spawn"; readonly player: number; readonly yaw: number }
  /** A bot sees a player and starts to fight (voice lines). */
  | { readonly type: "spot"; readonly player: number; readonly target: number }
  /** A guard notices something or takes cover (voice lines). The rules of the match do not use it. */
  | { readonly type: "remark"; readonly player: number; readonly remark: GuardRemark }
  | { readonly type: "shot"; readonly player: number; readonly shot: number; readonly end: Vec3 }
  /** A weapon with `chargeSeconds` starts its charge. The shot comes at the end, if the player still stands. */
  | { readonly type: "charge"; readonly player: number }
  /** The rocket of the shot number `shot` of this player bursts. */
  | { readonly type: "burst"; readonly player: number; readonly shot: number; readonly weapon: string; readonly point: Vec3 }
  /** A player fell into deep water and died. */
  | { readonly type: "drown"; readonly player: number }
  /** A player swung the weapon in the hand (`melee`). A hit also gives a "hit" event with `melee`. */
  | { readonly type: "melee"; readonly player: number; readonly hit: boolean }
  /** A player took the weapon of an item. `left` lies at the feet of the player now. Without it, a slot was free. */
  | { readonly type: "swap"; readonly player: number; readonly weapon: string; readonly left?: string }
  /** A player took ammo from a box, or from a weapon like one of their own. */
  | { readonly type: "ammo"; readonly player: number; readonly ammo: string; readonly rounds: number }
  /** A player used a restoring item. `health`: what it gave. `kept`: the player only put it into the bag. */
  | { readonly type: "restore"; readonly player: number; readonly item: string; readonly health: number; readonly kept?: true }
  /** A player finished the work on an object (`object`: the index in `levelObjects`), for example opened a door. */
  | { readonly type: "object"; readonly player: number; readonly object: number }
  /** A rule module gives points to a player. Only a match with the goal `mission` counts them (`versus.ts`). */
  | { readonly type: "points"; readonly player: number; readonly points: number }
  /** The mission is won. `player` did the last part. The match host adds the result. */
  | { readonly type: "goal"; readonly player: number }
  /** The result of a won mission: the time since the first player joined, and the restarts after all players were down. */
  | {
      readonly type: "won";
      readonly player: number;
      readonly seconds: number;
      readonly retries: number;
      /** Only when a rule module counts them: the enemies that the players took down, and the enemies that left the match alive. */
      readonly enemies?: { readonly takenDown: number; readonly gotAway: number };
    }
  | (HitSource & {
      readonly type: "hit";
      readonly attacker: number;
      readonly victim: number;
      readonly zone: HitZone;
      readonly damage: number;
      readonly killed: boolean;
      readonly point: Vec3;
    });

/** Where a hit came from. Without a field, from a shot. A rule module can add its own. */
export interface HitSource {
  /** A melee swing. */
  readonly melee?: true;
  /** A melee swing from behind at an enemy that had noticed nobody. */
  readonly takedown?: true;
}

export interface Seat {
  readonly state: PlayerState;
  /** The brain of an AI enemy. A seat without it is a human player. */
  readonly bot?: BotBrain;
  /** A bot spawn point. A seat with it does not respawn after a death. */
  readonly post?: LevelEnemy;
  readonly queue: PlayerInput[];
  lastInput: PlayerInput;
  acknowledged: number;
  idleTicks: number;
  /** The tick of the last damage. Regeneration waits for some time after it. */
  hurtTick?: number;
  /** The tick of the last splash that the bots heard. A human in water splashes once in `splashEverySeconds`. */
  splashTick?: number;
  /** A dead bot moves to this place and yaw while it falls, so its body does not lie in another body (`bodies` in bots.json). */
  lying?: { readonly x: number; readonly z: number; readonly yaw: number };
  /** A beaten bot that fades (`defeat.fade` in characters.json) leaves the match at this tick. */
  goneTick?: number;
  /** Checkpoint of a human: the last calm place. The player respawns there. On a carrier, it moves along. */
  checkpoint?: SpawnPlace;
  /** The ticks in a row in which the place of the human was calm. */
  calmTicks?: number;
  /** The interact button was down in the last input. Each use needs a new press. */
  interactHeld?: boolean;
  /** The melee button was down in the last input. A swing needs a new press. */
  meleeHeld?: boolean;
  /** The trigger was down in the last input. */
  fireHeld?: boolean;
  /** The tick at which the running melee swing lands. */
  strikeTick?: number;
  /** The heal button was down in the last input. Each use needs a new press. */
  healHeld?: boolean;
  /** The body flies back after a hit with `knockback`. It ends at the respawn. */
  thrown?: boolean;
  readonly staging?: Staging;
}

/** The staging of a scene actor (`scene.ts`). A normal player has none of it. */
export interface Staging {
  /** The actor starts here and not at a spawn point. */
  readonly at?: { readonly position: Vec3; readonly yaw: number };
  /** Hits hurt the actor, but its health never goes below 1. */
  readonly neverDies?: boolean;
  /** The part of each hit that hurts the actor, 0 to 1. Default 1. */
  readonly takesDamage?: number;
  /** The actor does not come back after a death. */
  readonly staysDown?: boolean;
  /** The actor is on the side of the guards: they do not fight it and their shots do not hit it. */
  readonly withGuards?: boolean;
}

/** A rocket in the air. It flies straight, so a client can show it from the "shot" and "burst" events alone. */
interface Rocket {
  readonly owner: number;
  readonly shot: number;
  readonly weapon: string;
  readonly direction: Vec3;
  position: Vec3;
  /** Meters to the wall in front, or to the end of the range. */
  left: number;
}

type HistoryFrame = ReadonlyMap<number, Target>;

export interface Simulation {
  readonly level: Level;
  tick(): number;
  /**
   * Adds a player. `weapon` must exist (see `hasWeapon`). Without it the player gets the start weapon of the character.
   * `character` must exist (see `hasCharacter`). Without it the player is the default character.
   * `costume`: the costume color of a player in a room.
   * `staging` is only for the actors of a scene.
   */
  addPlayer(id: number, weapon?: string, character?: string, staging?: Staging, costume?: number): void;
  /** Adds an AI enemy at its spawn point. It has the start weapon of its character and does not respawn. */
  addBot(id: number, enemy: LevelEnemy): void;
  isBot(id: number): boolean;
  /** The current state of the brain of a bot (tests and debug views). */
  botMode(id: number): BotBrain["mode"] | undefined;
  /** The move that a rule module gives a body in this tick, or undefined. */
  act(id: number): BodyAct | undefined;
  /**
   * Checkpoint restart: each living bot goes back to its post with full health and a calm brain.
   * Dead bots stay down. The players respawn at their checkpoints.
   */
  resetBots(): void;
  /** The checkpoint of a player, or undefined (tests and tools). */
  checkpoint(id: number): { readonly position: Vec3; readonly yaw: number } | undefined;
  removePlayer(id: number): void;
  /** Tells if the mission is won. The next one needs `resetMission`. */
  won(): boolean;
  /** Versus: puts a full weapon in the hands of a player. */
  setWeapon(id: number, weapon: string): void;
  /** Versus: the player does not come back after the next death. */
  retire(id: number): void;
  /** Versus: nobody takes damage (after the end of the match). */
  setTruce(on: boolean): void;
  /** The state of the clean-up phase, or undefined before it starts. */
  cleanup(): CleanupState | undefined;
  /** Starts the mission goal again (a new mission after the last player left). */
  resetMission(): void;
  queueInput(id: number, input: PlayerInput): void;
  /** Runs one tick and gives the events of this tick. */
  step(): GameEvent[];
  players(): readonly PlayerState[];
  /** The weapon items in the world (`pickups.ts`). */
  items(): readonly WorldItem[];
  /** The state of the rule modules (`module.ts`). It is live: copy it to keep it. */
  extras(): ModuleState;
  /** The enemies that left the match alive. Undefined when no rule module counts them. */
  gotAway(): number | undefined;
  /** The state of each object of the level, in the order of `levelObjects` (`objects.ts`). */
  objects(): readonly ObjectState[];
  /** Gives the number of the last input that the simulation used. */
  acknowledged(id: number): number;
}

function aimDirection(state: PlayerState): Vec3 {
  const { yaw, pitch } = aimAngles(state);
  return directionFrom(yaw, pitch);
}

function neutralInput(yaw: number): PlayerInput {
  return {
    sequence: 0,
    moveRight: 0,
    moveForward: 0,
    yaw,
    pitch: 0,
    jump: false,
    fire: false,
    reload: false,
    run: false,
    crouch: false,
    viewTick: 0,
  };
}

/** The ids of the enemies that a rule module adds. The match host counts its own from 10 000. */
const FIRST_ADDED_ID = 1_000_000;

const navGrids = new Map<Level, NavGrid>();
const shutGrids = new Map<Level, Map<string, NavGrid>>();

/** The walk grid of a level. It is made once, at the first bot of the level. */
export function navGridOf(level: Level): NavGrid {
  let grid = navGrids.get(level);
  if (!grid) navGrids.set(level, (grid = buildNavGrid(level)));
  return grid;
}

/** The walk grid with the objects that block now. It has the node numbers of the open grid. */
function gridWithObjects(level: Level, states: readonly ObjectState[]): NavGrid {
  const shut = solidObjects(level, states);
  if (shut.length === 0) return navGridOf(level);
  let grids = shutGrids.get(level);
  if (!grids) shutGrids.set(level, (grids = new Map()));
  const key = doneKey(states);
  let grid = grids.get(key);
  if (!grid) grids.set(key, (grid = buildNavGrid(level, undefined, shut)));
  return grid;
}

function newPlayerState(id: number, character: string, weapon: string): PlayerState {
  return {
    id,
    character,
    weapon,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    onGround: true,
    yaw: 0,
    pitch: 0,
    jumpHeld: false,
    crouch: 0,
    health: 0,
    alive: false,
    respawnTicks: 0,
    ammo: 0,
    cooldownTicks: 0,
    reloadTicks: 0,
    shotCount: 0,
    bloom: 0,
    meleeTicks: 0,
    meleeCount: 0,
    blockedShots: 0,
  };
}

export interface SimulationOptions {
  /** Health regeneration of the players (not the bots). */
  readonly regenerate?: Regeneration;
  /** A difficulty id of bots.json. Without it, the default difficulty. */
  readonly difficulty?: string;
  /** Checkpoints: a place counts as calm when no bot fights or sees the player for this time. */
  readonly checkpoints?: { readonly calmSeconds: number };
  /** The clean-up phase: the guards that the players missed hunt them at the end. */
  readonly cleanup?: CleanupRules;
  /** The players can win: the goals of the level apply (`goals.ts`), and those of the rule modules. */
  readonly mission?: boolean;
  /** Reloads take nothing from the reserve. */
  readonly endlessAmmo?: boolean;
  /** How many weapons and tools a player carries (`tools.ts`). Without it, `carry` of game.json. */
  readonly carry?: number;
  /** All players are one team against the guards. */
  readonly team?: TeamRules;
  /** Players against players (`versus.ts`). */
  readonly versus?: {
    /** A player comes back at one of these at random, not near another player. */
    readonly spawns: readonly { readonly position: Vec3; readonly yaw: number }[];
    /** 0 to 1. The same seed gives the same places. */
    readonly seed: number;
    readonly nearMeters: number;
    /** No damage after a spawn for this time, until the first shot. */
    readonly protectSeconds: number;
    /** Each hit takes a player down. */
    readonly oneHit: boolean;
    /** The weapon spots and lucky crates of the level work. */
    readonly items: boolean;
  };
}

/**
 * The zone and damage of a hit. A bot never kills a player with one lucky head hit (`headHitsAs`), and its shots on
 * players do `damageScale` of the damage (`shots` in bots.json). Player against player keeps the weapon rules.
 */
export function hitDamage(
  weapon: WeaponData,
  zone: HitZone,
  health: number,
  by: { readonly botShot: boolean; readonly botVictim: boolean; readonly shots: BotTuning["shots"]; /** Meters, for the falloff. */ readonly distance?: number },
): { zone: HitZone; damage: number } {
  const counted: HitZone = by.botShot && zone === "head" ? (by.shots.headHitsAs as HitZone) : zone;
  // A guard's shot at a player has its own damage: the balance of the player's weapons does not change the difficulty.
  const guardShot = by.botShot && !by.botVictim;
  const scale = guardShot ? by.shots.damageScale : 1;
  const source = guardShot ? { ...weapon, damage: weapon.guardDamage ?? weapon.damage, falloff: undefined } : weapon;
  // Scale the full damage, then cap it at the health left. A lethal zone gives Infinity, so it still kills.
  return { zone: counted, damage: Math.min(health, damageFor(source, counted, Infinity, by.distance) * scale) };
}

/** A thrown body on the ground loses this speed each second (m/s per s). */
const bodySlowdown = tuning.thrownBodySlowdown;

/** The shortest distance between two segments on the floor, each [ax, az, bx, bz]. */
function segmentDistance(p: readonly number[], q: readonly number[]): number {
  const pointToSegment = (x: number, z: number, s: readonly number[]) => {
    const dx = s[2]! - s[0]!;
    const dz = s[3]! - s[1]!;
    const t = clamp(((x - s[0]!) * dx + (z - s[1]!) * dz) / (dx * dx + dz * dz || 1), 0, 1);
    return Math.hypot(x - (s[0]! + dx * t), z - (s[1]! + dz * t));
  };
  const cross = (ax: number, az: number, bx: number, bz: number, cx: number, cz: number) => (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
  const d1 = cross(p[0]!, p[1]!, p[2]!, p[3]!, q[0]!, q[1]!);
  const d2 = cross(p[0]!, p[1]!, p[2]!, p[3]!, q[2]!, q[3]!);
  const d3 = cross(q[0]!, q[1]!, q[2]!, q[3]!, p[0]!, p[1]!);
  const d4 = cross(q[0]!, q[1]!, q[2]!, q[3]!, p[2]!, p[3]!);
  if (d1 * d2 < 0 && d3 * d4 < 0) return 0;
  return Math.min(
    pointToSegment(p[0]!, p[1]!, q),
    pointToSegment(p[2]!, p[3]!, q),
    pointToSegment(q[0]!, q[1]!, p),
    pointToSegment(q[2]!, q[3]!, p),
  );
}

export function createSimulation(base: Level, options: SimulationOptions = {}): Simulation {
  const solid = objectLevel(base);
  /** A checkpoint restart keeps the state of the objects. */
  let objects: ObjectState[] = newObjects(base);
  /** The level with the changes of the rule modules. The walk grid uses `base`. */
  let level: Level = solid.level;
  /** The rule modules of this match. */
  const runs: ModuleRun[] = [];
  const seats = new Map<number, Seat>();
  const history = new Map<number, HistoryFrame>();
  const rewindTicks = secondsToTicks(tuning.maxRewindSeconds);
  const idleTicks = secondsToTicks(tuning.idleSeconds);
  let tick = 0;
  let events: GameEvent[] = [];
  let won = false;
  let nav: NavGrid | undefined;
  /** The fire tokens of the bots: the target, the end of the right to shoot, and the end of the rest after it. */
  const fireTokens = new Map<number, { target: number; until: number; restUntil: number }>();
  /** The tick of the last bot shot at each target. */
  const lastShots = new Map<number, number>();
  /** The bots that hunt, with the number of each hunter and the tick of its last question. */
  const hunters = new Map<number, { target: number | undefined; slot: number; tick: number }>();
  const bots = botTuning(options.difficulty);
  /** The fighting style of each guard of the level, by the name of the guard. */
  const styles = guardStyles(base);
  const guardTuning = (post: LevelEnemy, character: CharacterData) =>
    styleTuning(rankTuning(bots, character), styles.get(post.name), rankHealth(bots, character));
  /** The clean-up phase runs (`CleanupRules`). */
  let cleanup = false;
  /** The guards that hunt the players. */
  let sent: number[] = [];
  /** The last shot, or the last guard that started to hunt. */
  let actionTick = 0;
  /** A player was in a target zone. */
  let reachedTarget = false;
  /** The shortest walk distance from a player to the target zone in this mission. */
  let progress = Infinity;
  let goalDistances: Float32Array | undefined;
  /** Gives the state of the objects to the collision and to the walk grid of the guards. */
  const placeObjects = () => {
    solid.place(objects);
    nav = undefined;
    goalDistances = undefined;
  };
  let nextAddedId = FIRST_ADDED_ID;
  const match: Match = {
    base,
    options,
    rewindTicks,
    seats,
    get level() {
      return level;
    },
    get tick() {
      return tick;
    },
    get items() {
      return items;
    },
    get world() {
      return world;
    },
    get objects() {
      return objects;
    },
    get won() {
      return won;
    },
    win,
    emit: (event) => void events.push(event),
    add(enemy) {
      nextAddedId += 1;
      addBot(nextAddedId, enemy);
      return nextAddedId;
    },
    remove: (id) => void seats.delete(id),
    hold,
    lyingPlace,
    besideTeam,
    hurt,
    places: () => runs.flatMap((run) => run.places?.() ?? []),
  };
  for (const module of modules()) {
    const run = module.start(match);
    if (!run) continue;
    runs.push(run);
    level = run.level ?? level;
  }
  const carrierOf = (body: { readonly x: number; readonly y: number; readonly z: number }): Carrier | undefined => firstOf(runs, (run) => run.carrier?.(body));
  /** The weapon items in the world. The level gives the spots and crates. Dropped and left weapons come later. */
  const startItems = () => {
    const own = options.versus?.items === false ? [] : levelItems(level);
    return [...own, ...runs.flatMap((run) => run.items?.() ?? []).map((item, index): WorldItem => ({ id: own.length + 1 + index, ...item }))];
  };
  let items: WorldItem[] = startItems();
  /** Versus and team: the tick until which a player takes no damage after a spawn. */
  const protectedUntil = new Map<number, number>();
  /** Versus: these players do not come back. */
  const retired = new Set<number>();
  let truce = false;
  let rockets: Rocket[] = [];
  /** The player who did the last thing for a goal of the level. */
  let lastDoer: number | undefined;
  let nextItemId = 1_000;
  const timers = levelObjects(base).flatMap(({ kind }, index) => (objectKind(kind).accepts === AUTO && objectKind(kind).work ? [index] : []));
  /** The tick from which the next press on an object counts (`pauseSeconds`). */
  const pauses = new Map<number, number>();
  const shouts: { from: PlayerState; target: number; place: { x: number; y: number; z: number } }[] = [];
  const world: BotWorld = {
    get tick() {
      return tick;
    },
    level,
    get nav() {
      nav ??= gridWithObjects(base, objects);
      return nav;
    },
    get players() {
      return [...seats.values()].map((seat) => seat.state);
    },
    isBot: (id) => onGuardSide(seats.get(id)),
    shout: (from, target, place) => void shouts.push({ from, target, place }),
    spotted: (bot, target) => void events.push({ type: "spot", player: bot, target }),
    remark: (bot, remark) => void events.push({ type: "remark", player: bot, remark }),
    mayFire(bot, target) {
      const held = fireTokens.get(bot);
      if (held && held.target === target && tick < held.until) {
        lastShots.set(target, tick);
        return true;
      }
      if (held && tick < held.restUntil) return false;
      // Free the tokens that ran out or belong to dead bots.
      for (const [id, token] of fireTokens) {
        if (tick >= token.until || !seats.get(id)?.state.alive) fireTokens.delete(id);
      }
      const shooters = [...fireTokens.values()].filter((token) => token.target === target && tick < token.until).length;
      if (shooters >= bots.combat.shootersPerTarget) return false;
      // A pause between two shooters. Without it, bots that take turns shoot faster than one bot.
      if (tick - (lastShots.get(target) ?? -Infinity) < secondsToTicks(bots.combat.handoverSeconds)) return false;
      lastShots.set(target, tick);
      const [shortest, longest] = bots.combat.fireTokenSeconds as [number, number];
      const until = tick + secondsToTicks(shortest + (longest - shortest) * hash01(bot, tick));
      fireTokens.set(bot, { target, until, restUntil: until + secondsToTicks(bots.combat.tokenRestSeconds) });
      return true;
    },
    mayHunt(bot, target) {
      for (const [id, hunter] of hunters) {
        if (tick - hunter.tick > 1 || !seats.get(id)?.state.alive) hunters.delete(id);
      }
      const held = hunters.get(bot);
      if (held && held.target === target) {
        held.tick = tick;
        return held.slot;
      }
      const hunterLimit = sent.includes(bot) || runs.some((run) => run.huntsFreely?.(bot)) ? Infinity : bots.combat.huntersPerTarget;
      const taken = [...hunters.values()].filter((hunter) => hunter.target === target).map((hunter) => hunter.slot);
      for (let slot = 0; slot < hunterLimit; slot += 1) {
        if (taken.includes(slot)) continue;
        hunters.set(bot, { target, slot, tick });
        return slot;
      }
      return undefined;
    },
    releaseFire(bot) {
      const held = fireTokens.get(bot);
      if (held && tick < held.until) fireTokens.set(bot, { ...held, until: tick, restUntil: tick });
    },
  };

  function onGuardSide(seat: Seat | undefined): boolean {
    return seat !== undefined && (seat.bot !== undefined || seat.staging?.withGuards === true);
  }

  /** Tells if two seats do not hurt each other: two guards, or two players of a team. */
  function sameSide(a: Seat | undefined, b: Seat | undefined): boolean {
    return onGuardSide(a) === onGuardSide(b) && (options.team !== undefined || onGuardSide(a));
  }

  /**
   * Team: a free place beside a living teammate. The teammate without damage for the longest time counts, and before
   * all others one that a rule module prefers. Undefined without a living teammate.
   */
  function besideTeam(id: number): { readonly position: Vec3; readonly yaw: number } | undefined {
    if (!options.team) return undefined;
    const team = [...seats.values()].filter((seat) => !seat.bot && seat.state.id !== id && seat.state.alive);
    const preferred = (seat: Seat) => (runs.some((run) => run.prefersMate?.(seat.state)) ? 1 : 0);
    const mates = team.sort((a, b) => preferred(b) - preferred(a) || (a.hurtTick ?? 0) - (b.hurtTick ?? 0)).map((seat) => seat.state);
    const best = mates[0];
    if (!best) return undefined;
    // On a narrow pier, the place beside another teammate can be the free one.
    for (const mate of mates.filter((other) => Math.hypot(other.x - best.x, other.y - best.y, other.z - best.z) < tuning.teamSpawn.groupMeters)) {
      const position = freePlaceBeside(mate, mates);
      if (position) return { position, yaw: best.yaw };
    }
    return { position: [best.x, best.y, best.z], yaw: best.yaw };
  }

  /** A place with floor and room at the side of a player, with no wall between them and not in another teammate. */
  function freePlaceBeside(mate: PlayerState, mates: readonly PlayerState[]): Vec3 | undefined {
    const { meters: distances, degrees: angles, stepMeters } = tuning.teamSpawn;
    const chest: Vec3 = [mate.x, mate.y + 1, mate.z];
    for (const meters of distances) {
      for (const degrees of angles) {
        const way = directionFrom(mate.yaw + (degrees * Math.PI) / 180, 0);
        if (raycastLevel(level, chest, way, meters) !== undefined) continue;
        const over = addScaled(chest, way, meters);
        const drop = raycastLevel(level, over, [0, -1, 0], 1 + stepMeters);
        if (drop === undefined) continue;
        const position: Vec3 = [over[0], over[1] - drop + 0.01, over[2]];
        if (level.deepWater !== undefined && position[1] < level.deepWater) continue;
        const body = { ...mate, x: position[0], y: position[1], z: position[2] };
        if (!hasRoom(body, level, 0)) continue;
        if (mates.some((other) => Math.hypot(other.x - body.x, other.z - body.z) < Math.min(...distances) * 0.9)) continue;
        return position;
      }
    }
    return undefined;
  }

  /** Uses the spawn point with the largest distance to the nearest living player. */
  function chooseSpawn(id: number) {
    const points = options.versus?.spawns ?? level.spawns;
    if (options.versus) {
      const { nearMeters, seed } = options.versus;
      const others = [...seats.values()].filter(({ state }) => state.id !== id && state.alive);
      const free = points.filter(({ position: [x, , z] }) => others.every(({ state }) => Math.hypot(state.x - x, state.z - z) > nearMeters));
      if (free.length > 0) return free[Math.floor(hash01(id * 31 + 7 + Math.floor(seed * 1e6), tick) * free.length) % free.length]!;
    }
    let best = points[0];
    let bestDistance = -1;
    for (const spawn of points) {
      let nearest = Number.MAX_VALUE;
      for (const { state } of seats.values()) {
        if (state.id === id || !state.alive) continue;
        nearest = Math.min(nearest, Math.hypot(state.x - spawn.position[0], state.z - spawn.position[2]));
      }
      if (nearest > bestDistance) {
        best = spawn;
        bestDistance = nearest;
      }
    }
    if (!best) throw new Error(`The level "${level.id}" has no spawn points.`);
    return best;
  }

  function spawn(state: PlayerState, post?: Pick<LevelEnemy, "position" | "yaw">): void {
    const point = post ?? besideTeam(state.id) ?? checkpointPlace(seats.get(state.id)) ?? chooseSpawn(state.id);
    [state.x, state.y, state.z] = point.position;
    state.vx = state.vy = state.vz = 0;
    state.onGround = true;
    state.yaw = point.yaw;
    state.pitch = 0;
    state.crouch = 0;
    if (post) clearOfWalls(state, level);
    state.health = getCharacter(state.character).health;
    state.ammo = getWeapon(state.weapon).magazine;
    if (state.tools) state.tools = state.tools.map(({ weapon }) => fullTool(weapon));
    refillReserves(state);
    state.cooldownTicks = 0;
    state.reloadTicks = 0;
    state.chargeTicks = 0;
    state.respawnTicks = 0;
    state.alive = true;
    if (options.versus) {
      state.versus = true;
      protectedUntil.set(state.id, tick + secondsToTicks(options.versus.protectSeconds));
    }
    if (options.team && !post) protectedUntil.set(state.id, tick + secondsToTicks(options.team.protectSeconds));
    events.push({ type: "spawn", player: state.id, yaw: point.yaw });
  }

  /**
   * The place of the checkpoint of a seat in the level. A checkpoint on a carrier moves with it. A rule module can give
   * a place to a player without a checkpoint.
   */
  function checkpointPlace(seat: Seat | undefined): { readonly position: Vec3; readonly yaw: number } | undefined {
    if (seat?.bot) return undefined;
    const point = seat?.checkpoint ?? firstOf(runs, (run) => run.spawnPlace?.());
    if (!point?.carrier) return point;
    const pose = point.carrier.pose();
    return { position: toWorld(pose, point.position), yaw: wrapAngle(point.yaw + pose.yaw) };
  }

  /** Puts a body at a place and stops it. */
  function hold(state: PlayerState, place: Vec3): void {
    [state.x, state.y, state.z] = place;
    state.vx = state.vy = state.vz = 0;
    state.onGround = true;
  }

  /** Gives the other players at a past time. It blends the two nearest ticks, as the client does. */
  function targetsAt(viewTick: number, shooter: number): Target[] {
    // Bots do not hit bots, and teammates do not hit each other. Their shots fly through each other. The villains of a
    // scene count as bots.
    const own = seats.get(shooter);
    const time = clamp(viewTick, tick - rewindTicks, tick - 1);
    const before = history.get(Math.floor(time));
    const after = history.get(Math.ceil(time));
    const part = time - Math.floor(time);
    const targets: Target[] = [];
    for (const { state } of seats.values()) {
      if (state.id === shooter || !state.alive) continue;
      if (sameSide(own, seats.get(state.id))) continue;
      const a = before?.get(state.id);
      const b = after?.get(state.id);
      if (!a || !b) continue;
      const past: Target = {
        id: state.id,
        character: state.character,
        x: a.x + (b.x - a.x) * part,
        y: a.y + (b.y - a.y) * part,
        z: a.z + (b.z - a.z) * part,
        yaw: a.yaw + wrapAngle(b.yaw - a.yaw) * part,
        crouch: (a.crouch ?? 0) + ((b.crouch ?? 0) - (a.crouch ?? 0)) * part,
      };
      // The walls of a carrier are at their place of now. A target on it moves to the same place of now.
      targets.push(runs.reduce((body, run) => run.past?.(body, time) ?? body, past));
    }
    return targets;
  }

  function goDown(state: PlayerState): void {
    state.alive = false;
    state.vx = state.vy = state.vz = 0;
    const seat = seats.get(state.id);
    const fade = seat?.bot ? getCharacter(state.character).defeat?.fade : undefined;
    if (seat && fade) seat.goneTick = tick + secondsToTicks(fade.afterSeconds + fade.seconds);
    state.respawnTicks = secondsToTicks(options.team && !seats.get(state.id)?.bot ? options.team.respawnSeconds : tuning.respawnSeconds);
  }

  /** A body that sinks in deep water dies. */
  function drown(state: PlayerState): void {
    if (level.deepWater === undefined || !state.alive || state.y > level.deepWater - tuning.drownDepthMeters) return;
    state.health = 0;
    goDown(state);
    events.push({ type: "drown", player: state.id });
  }

  function fire(shooter: PlayerState, viewTick: number): void {
    protectedUntil.delete(shooter.id);
    const weapon = getWeapon(shooter.weapon);
    const origin = aimOrigin(shooter, level);
    const direction = shotDirection(shooter);
    const wall = raycastLevel(level, origin, direction, weapon.range) ?? weapon.range;
    const hit = raycastTargets(targetsAt(viewTick, shooter.id), origin, direction, wall);
    const end = addScaled(origin, direction, weapon.rocket || weapon.flash ? wall : (hit?.distance ?? wall));
    events.push({ type: "shot", player: shooter.id, shot: shooter.shotCount, end });

    if (weapon.rocket) {
      rockets.push({ owner: shooter.id, shot: shooter.shotCount, weapon: shooter.weapon, direction, position: origin, left: wall });
      return;
    }
    if (!seats.get(shooter.id)?.bot) workInAim(shooter, weapon.effect ? 1 : weapon.damage, direction, hit?.distance);
    if (weapon.effect) return;
    if (weapon.flash) {
      const inPicture = Math.cos((weapon.flash.halfAngleDegrees * Math.PI) / 180);
      for (const target of targetsAt(viewTick, shooter.id)) {
        const seen = freeLine(origin, target, weapon.range);
        const caught = seats.get(target.id)?.state;
        if (!seen || !caught) continue;
        const along = seen.to[0] * direction[0] + seen.to[1] * direction[1] + seen.to[2] * direction[2];
        if (along >= inPicture) applyHit(shooter, caught, "body", seen.point, seen.distance);
      }
      return;
    }
    const victim = hit && seats.get(hit.id)?.state;
    if (!hit || !victim) return;
    applyHit(shooter, victim, hit.zone, end, hit.distance);
    throwBack(victim, weapon, direction);
  }

  /** The tool in the hand works on the object in its aim (`objects.ts`). A body at `bodyAt` meters catches a shot before it. */
  function workInAim(state: PlayerState, amount: number, aim: Vec3, bodyAt = Infinity): void {
    const tool = getWeapon(state.weapon);
    const index = objectInAim(level, objects, tool, aimOrigin(state, level), aim, bodyAt);
    if (index !== undefined) work(state, index, amount);
  }

  /** Puts work into an object that is ready for it. */
  function work(state: PlayerState, index: number, amount: number): void {
    if (!objectReady(base, objects, index)) return;
    objects[index] = workOn(levelObjects(base)[index]!.kind, objects[index]!, amount);
    if (!objects[index].done) return;
    lastDoer = state.id;
    events.push({ type: "object", player: state.id, object: index });
    // An object with the effect "auto" follows as soon as all that it needs is done. It can be the need of the next one.
    levelObjects(base).forEach(({ kind }, next) => {
      if (objectKind(kind).accepts === AUTO && !objectKind(kind).work) work(state, next, Infinity);
    });
    placeObjects();
  }

  /** The objects with the effect "auto" that take some seconds. The time stands while no player lives. */
  function runTimers(): void {
    const human = [...seats.values()].find((seat) => !seat.bot && seat.state.alive)?.state;
    if (human && !won) for (const index of timers) work(human, index, TICK_SECONDS);
  }

  function win(player: number): void {
    if (won) return;
    won = true;
    events.push({ type: "goal", player });
  }

  /** The goals of the level (`goals.ts`). */
  function checkGoals(): void {
    if (!options.mission || won || !base.goals?.length) return;
    const players = [...seats.values()].filter((seat) => !seat.bot && seat.state.alive).map((seat) => seat.state);
    if (players.length === 0 || nextGoal(base, objects, guardsAlive(), players, { advice: false })) return;
    // The player at the way out wins. Without one, the player who did the last thing.
    const way = base.goals.find((goal) => goal.type === "reach");
    const zone = way && base.targets?.find(({ name }) => name === way.zone);
    const there = zone && players.find(({ x, y, z }) => inside(zone, [x, y, z]));
    win((there ?? players.find(({ id }) => id === lastDoer) ?? players[0]!).id);
  }

  /** The chest or the head of a target, if no wall is between it and `from`. */
  function freeLine(from: Vec3, target: Pick<Target, "x" | "y" | "z" | "crouch">, range: number): { point: Vec3; distance: number; to: Vec3 } | undefined {
    for (const share of [0.65, 1]) {
      const point: Vec3 = [target.x, target.y + eyeHeight(target.crouch) * share, target.z];
      const way: Vec3 = [point[0] - from[0], point[1] - from[1], point[2] - from[2]];
      const distance = Math.hypot(...way);
      if (distance > range) continue;
      if (distance < 1e-6) return { point, distance, to: [0, 1, 0] };
      const to: Vec3 = [way[0] / distance, way[1] / distance, way[2] / distance];
      if (raycastLevel(level, from, to, distance) === undefined) return { point, distance, to };
    }
    return undefined;
  }

  /** The body of a player that a strong shot took down flies back. A dead bot keeps its own fall. */
  function throwBack(victim: PlayerState, weapon: WeaponData, direction: Vec3): void {
    const seat = seats.get(victim.id);
    if (!weapon.knockback || !seat || seat.bot || victim.alive) return;
    const flat = Math.hypot(direction[0], direction[2]) || 1;
    victim.vx = (direction[0] / flat) * weapon.knockback.speed;
    victim.vz = (direction[2] / flat) * weapon.knockback.speed;
    victim.vy = weapon.knockback.up;
    victim.onGround = false;
    seat.thrown = true;
  }

  /** One tick of a flying body: it falls, and it slows down on the ground. */
  function flyBack(state: PlayerState): void {
    if (state.onGround) {
      const speed = Math.hypot(state.vx, state.vz);
      const keep = speed > 0 ? Math.max(0, speed - bodySlowdown * TICK_SECONDS) / speed : 0;
      state.vx *= keep;
      state.vz *= keep;
    }
    state.vy = approach(state.vy, -movementTuning.maxFallSpeed, movementTuning.gravity * TICK_SECONDS);
    moveBody(state, level, TICK_SECONDS);
  }

  function moveRockets(): void {
    rockets = rockets.filter((rocket) => {
      const weapon = getWeapon(rocket.weapon);
      const { metersPerSecond, burstMeters, edgeShare } = weapon.rocket!;
      const owner = seats.get(rocket.owner);
      if (!owner) return false;
      const way = Math.min(rocket.left, metersPerSecond * TICK_SECONDS);
      const targets = [...seats.values()].filter(({ state }) => state.alive && state !== owner.state && !sameSide(owner, seats.get(state.id))).map(({ state }) => state);
      const direct = raycastTargets(targets, rocket.position, rocket.direction, way);
      rocket.position = addScaled(rocket.position, rocket.direction, direct?.distance ?? way);
      rocket.left -= way;
      if (!direct && rocket.left > 1e-6) return true;
      events.push({ type: "burst", player: rocket.owner, shot: rocket.shot, weapon: rocket.weapon, point: rocket.position });
      // The test lines start a little before the wall. On the wall, each line would meet it at once.
      const middle = addScaled(rocket.position, rocket.direction, -0.1);
      for (const state of targets) {
        const seen = freeLine(middle, state, burstMeters);
        if (!seen && direct?.id !== state.id) continue;
        const share = direct?.id === state.id ? 1 : 1 + (edgeShare - 1) * (seen!.distance / burstMeters);
        const damage = Math.min(state.health, weapon.damage * share);
        hurt(owner.state, state, "body", damage, seen?.point ?? rocket.position, {});
        throwBack(state, weapon, seen?.to ?? rocket.direction);
      }
      return false;
    });
  }

  /** The damage of a hit of the weapon in the hand of `attacker`, the death, and the weapon that a dead guard drops. */
  function applyHit(attacker: PlayerState, victim: PlayerState, hitZone: HitZone, point: Vec3, distance: number, melee = false): void {
    const weapon = getWeapon(attacker.weapon);
    const { zone, damage: full } = hitDamage(melee ? { ...weapon, damage: weapon.meleeDamage ?? weapon.damage } : weapon, hitZone, victim.health, {
      botShot: seats.get(attacker.id)?.bot !== undefined,
      botVictim: seats.get(victim.id)?.bot !== undefined,
      shots: bots.shots,
      distance,
    });
    hurt(attacker, victim, zone, full, point, melee ? { melee: true } : {});
  }

  /** Takes health from a player. It gives the damage. */
  function hurt(attacker: PlayerState, victim: PlayerState, zone: HitZone, full: number, point: Vec3, by: HitSource): number {
    const seat = seats.get(victim.id)!;
    const { neverDies, takesDamage = 1 } = seat.staging ?? {};
    // After the win, the end of the mission plays. Nobody falls in it.
    if (truce || (won && !seat.bot) || tick < (protectedUntil.get(victim.id) ?? 0)) return 0;
    if (options.versus?.oneHit) full = victim.health;
    const damage = neverDies ? Math.min(full * takesDamage, Math.max(0, victim.health - 1)) : full * takesDamage;
    victim.health -= damage;
    seat.hurtTick = tick;
    const killed = victim.health === 0;
    if (killed) {
      lastDoer = attacker.id;
      goDown(victim);
      if (seat.bot) {
        if (getCharacter(victim.character).defeat?.pose !== "stand") seat.lying = lyingPlace(victim);
        // A downed guard drops its weapon. Bots never take weapons.
        const place: Vec3 = firstOf(runs, (run) => run.dropPlace?.(victim)) ?? [victim.x, victim.y, victim.z];
        const { magazine, dropRounds = magazine } = getWeapon(victim.weapon);
        dropWeapon(victim.weapon, place, victim.yaw, pickups.dropSeconds, typeof dropRounds === "number" ? dropRounds : dropRounds[0]! + Math.floor(hash01(victim.id, tick) * (dropRounds[1]! - dropRounds[0]! + 1)));
      }
    }
    events.push({ type: "hit", attacker: attacker.id, victim: victim.id, zone, damage, killed, point, ...by });
    const source = seats.get(attacker.id);
    if (source) for (const run of runs) run.hit?.(source, victim, damage, by);
    return damage;
  }

  /** Puts a loose weapon on the floor. Over `maxLoose`, the oldest loose weapon goes away. */
  function dropWeapon(weapon: string, position: Vec3, yaw: number, seconds: number, rounds: number): void {
    items.push({ id: nextItemId, kind: "loose", position, yaw, weapon, ...(getWeapon(weapon).ammo === undefined ? {} : { rounds }), until: tick + secondsToTicks(seconds) });
    nextItemId += 1;
    const loose = items.filter((item) => item.kind === "loose");
    if (loose.length > pickups.maxLoose) items.splice(items.indexOf(loose[0]!), 1);
  }

  /** The weapon spots come back, loose weapons go away, and the lucky crates go to their next phase. */
  function updateItems(): void {
    for (let index = items.length - 1; index >= 0; index -= 1) {
      const item = items[index]!;
      if (item.until === undefined || tick < item.until) continue;
      if (item.kind === "loose") {
        items.splice(index, 1);
      } else if (item.kind === "spot") {
        item.weapon = item.home;
        delete item.until;
        if (getWeapon(item.home!).ammo !== undefined && !pickups.ammo?.spotRefills) item.spent = true;
      } else if (item.kind === "ammo") {
        item.ammo = item.home;
        item.rounds = ammoKind(item.home!).box;
        delete item.until;
      } else if (item.kind === "restore") {
        item.restores = item.home;
        delete item.until;
      } else {
        stepCrate(item);
      }
    }
  }

  /** A lucky crate at the end of a phase: rolling gives an offer, the offer ends in a rest, the rest ends ready. */
  function stepCrate(crate: WorldItem): void {
    const rules = pickups.luckyCrate;
    if (crate.phase === "rolling") {
      // The random choice of the sim: the same match gives the same weapon on the server and in each replay.
      const except = crate.opener === undefined ? undefined : seats.get(crate.opener)?.state.weapon;
      crate.phase = "offer";
      crate.weapon = crateWeapon(hash01(crate.id * 7_919 + 31, tick), except);
      crate.until = tick + secondsToTicks(rules.offerSeconds);
    } else if (crate.phase === "offer") {
      crate.phase = "rest";
      delete crate.weapon;
      delete crate.opener;
      crate.until = tick + secondsToTicks(rules.restSeconds);
    } else {
      crate.phase = "ready";
      delete crate.until;
    }
  }

  function guardsAlive(): number {
    let count = 0;
    for (const { bot, state } of seats.values()) if (bot && state.alive) count += 1;
    return count;
  }

  /** Takes the weapon of an item: into a free slot, or in the place of the one in the hand, which then stays at the feet. */
  function take(state: PlayerState, item: WorldItem, weapon: string): void {
    const empty = isEmptyHands(state.weapon);
    const left = empty || hasFreeSlot(state) ? undefined : state.weapon;
    const leftRounds = state.ammo;
    const { ammo, magazine } = getWeapon(weapon);
    const rounds = roundsIn(item);
    const tool = ammo === undefined || !state.reserves ? fullTool(weapon) : { weapon, ammo: Math.min(magazine, rounds) };
    if (left === undefined && !empty) {
      state.tools = [...state.tools!, tool];
      selectTool(state, state.tools.length - 1);
    } else setHand(state, tool);
    if (ammo !== undefined) addAmmo(state, ammo, rounds - tool.ammo);
    emptyPlace(item);
    if (left !== undefined) dropWeapon(left, [state.x, state.y, state.z], state.yaw, pickups.leftSeconds, leftRounds);
    events.push({ type: "swap", player: state.id, weapon, ...(left === undefined ? {} : { left }) });
  }

  /** The weapon of an item is gone. */
  function emptyPlace(item: WorldItem): void {
    if (item.kind === "loose") {
      items.splice(items.indexOf(item), 1);
    } else if (item.kind === "spot") {
      delete item.weapon;
      item.until = tick + secondsToTicks(pickups.spotRespawnSeconds);
    } else {
      item.phase = "rest";
      delete item.weapon;
      delete item.opener;
      item.until = tick + secondsToTicks(pickups.luckyCrate.restSeconds);
    }
  }

  /** A player who touches a box, or a weapon like one of their own, takes the ammo that fits. The rest stays. */
  function touchAmmo(state: PlayerState): void {
    const found = ammoInTouch(items, state);
    if (!found) return;
    const { item, ammo } = found;
    const held = roundsIn(item);
    const rounds = addAmmo(state, ammo, held);
    events.push({ type: "ammo", player: state.id, ammo, rounds });
    item.rounds = held - rounds;
    if (item.rounds > 0) return;
    delete item.rounds;
    if (item.kind !== "ammo") return emptyPlace(item);
    const { backAfterSeconds } = ammoKind(ammo);
    if (backAfterSeconds === undefined) items.splice(items.indexOf(item), 1);
    else {
      delete item.ammo;
      item.until = tick + secondsToTicks(backAfterSeconds);
    }
  }

  /** Gives health from a restoring item. */
  function restore(state: PlayerState, id: string): void {
    const given = Math.min(restoreItem(id).health, getCharacter(state.character).health - state.health);
    state.health += given;
    events.push({ type: "restore", player: state.id, item: id, health: given });
  }

  /** The button `heal`: one kept item. */
  function useSupply(state: PlayerState): void {
    const id = supplyToUse(state);
    if (id === undefined) return;
    state.supplies = { ...state.supplies, [id]: state.supplies![id]! - 1 };
    restore(state, id);
  }

  /** A player who touches a restoring item keeps it. Without room for it (or without `carry`), a hurt player uses it at once. */
  function touchRestore(state: PlayerState): void {
    const item = restoreInTouch(items, state);
    if (!item) return;
    const id = item.restores!;
    const { backAfterSeconds } = restoreItem(id);
    if (canKeep(state, id)) {
      state.supplies = { ...state.supplies, [id]: (state.supplies?.[id] ?? 0) + 1 };
      events.push({ type: "restore", player: state.id, item: id, health: 0, kept: true });
    } else restore(state, id);
    if (backAfterSeconds === undefined) items.splice(items.indexOf(item), 1);
    else {
      delete item.restores;
      item.until = tick + secondsToTicks(backAfterSeconds);
    }
  }

  /** Puts a weapon in the place of the one in the hand. */
  function setHand(state: PlayerState, taken: CarriedTool): void {
    if (state.tools) state.tools = state.tools.map((tool) => (tool.weapon === state.weapon ? taken : tool));
    holdTool(state, taken);
  }

  /**
   * Pushes a living bot out of another living body: bots do not stand inside each other or inside a player.
   * Two bots each move half the overlap. A bot moves the full overlap away from a player. A push into a wall stops.
   */
  function separateBots(): void {
    const bodies = [...seats.values()].filter((seat) => seat.state.alive);
    for (const seat of bodies) {
      if (!seat.bot) continue;
      const self = seat.state;
      for (const { state: other, bot } of bodies) {
        if (other.id === self.id || Math.abs(other.y - self.y) >= bodyHeight(0)) continue;
        // Each pair of bots once.
        if (bot && other.id < self.id) continue;
        let dx = self.x - other.x;
        let dz = self.z - other.z;
        let distance = Math.hypot(dx, dz);
        const overlap = bots.spacing.bodyMeters - distance;
        if (overlap <= 0) continue;
        if (distance < 1e-6) {
          // Two bodies at one point: a direction from the ids.
          const angle = hash01(self.id, other.id) * Math.PI * 2;
          dx = Math.cos(angle);
          dz = Math.sin(angle);
          distance = 1;
        }
        const share = bot ? overlap / 2 : overlap;
        push(self, (dx / distance) * share, (dz / distance) * share);
        if (bot) push(other, (-dx / distance) * share, (-dz / distance) * share);
      }
    }
  }

  function push(state: PlayerState, dx: number, dz: number): void {
    const moved = { ...state, x: state.x + dx, z: state.z + dz };
    if (!hasRoom(moved, level, state.crouch)) return;
    state.x = moved.x;
    state.z = moved.z;
  }

  /** The lying body of a dead bot from its feet point and yaw: a segment on the floor (see `bodies` in bots.json). */
  function bodySegment(x: number, z: number, yaw: number): [number, number, number, number] {
    const { fromMeters, toMeters } = botData.bodies;
    const backX = Math.sin(yaw);
    const backZ = Math.cos(yaw);
    return [x + backX * fromMeters, z + backZ * fromMeters, x + backX * toMeters, z + backZ * toMeters];
  }

  /**
   * The place and yaw at which a dying bot lies down: its own place and yaw, or the nearest turn in steps of
   * `stepDegrees` at which the body keeps `clearMeters` from each lying body and does not reach into a wall. Without
   * such a turn, the body may also slide up to `slideMeters` to a walkable place. Without any free place, the place
   * and turn with the most room.
   */
  function lyingPlace(state: PlayerState): { x: number; z: number; yaw: number } {
    const { fromMeters, toMeters, clearMeters, stepDegrees, slideMeters } = botData.bodies;
    const lying = [...seats.values()]
      .filter((seat) => seat.state !== state && !seat.state.alive && seat.lying !== undefined)
      .map((seat) => bodySegment(seat.lying!.x, seat.lying!.z, seat.lying!.yaw));
    const length = toMeters - fromMeters;
    let best = { x: state.x, z: state.z, yaw: state.yaw };
    let bestRoom = -Infinity;
    const places = [{ x: state.x, z: state.z }];
    const carrier = carrierOf(state);
    for (const distance of [slideMeters / 2, slideMeters]) {
      for (let i = 0; i < 8; i += 1) {
        const angle = (i * Math.PI) / 4;
        const x = state.x + Math.cos(angle) * distance;
        const z = state.z + Math.sin(angle) * distance;
        // A carrier has no walk grid. There, the body may slide on its own carrier.
        const onFloor = carrier ? carrier.carries({ x, y: state.y, z }) : world.nav.nodeAt(x, state.y, z) >= 0;
        if (onFloor && hasRoom({ ...state, x, z }, level, 0)) places.push({ x, z });
      }
    }
    const steps = Math.round(180 / stepDegrees);
    for (const { x, z } of places) {
      for (let i = 0; i <= steps * 2; i += 1) {
        const turn = ((i % 2 === 0 ? 1 : -1) * Math.ceil(i / 2) * stepDegrees * Math.PI) / 180;
        const yaw = wrapAngle(state.yaw + turn);
        const [ax, az, bx, bz] = bodySegment(x, z, yaw);
        const wall = raycastLevel(level, [ax, state.y + 0.3, az], [(bx - ax) / length, 0, (bz - az) / length], length + 0.2);
        if (wall !== undefined) continue;
        const room = Math.min(Infinity, ...lying.map((other) => segmentDistance([ax, az, bx, bz], other)));
        if (room >= clearMeters) return { x, z, yaw };
        if (room > bestRoom) {
          bestRoom = room;
          best = { x, z, yaw };
        }
      }
    }
    return best;
  }

  /** Moves a dead body toward its lying place. A half turn takes `turnSeconds`. The slide ends in the same time. */
  function settleBody(state: PlayerState, lying: { x: number; z: number; yaw: number }): void {
    const { turnSeconds, slideMeters } = botData.bodies;
    const turn = (Math.PI / turnSeconds) * TICK_SECONDS;
    const slide = (slideMeters / turnSeconds) * TICK_SECONDS;
    state.yaw = wrapAngle(state.yaw + clamp(wrapAngle(lying.yaw - state.yaw), -turn, turn));
    state.x = approach(state.x, lying.x, slide);
    state.z = approach(state.z, lying.z, slide);
  }

  /**
   * The place of a living human becomes its checkpoint when it was calm for `calmSeconds`: no bot fights,
   * chases, searches or is suspicious, and no living bot can see the head of the player.
   */
  function saveCheckpoints(calmSeconds: number): void {
    const living = [...seats.values()].filter((seat) => seat.bot && seat.state.alive);
    const busy = living.some((seat) => seat.bot!.mode !== "guard");
    for (const seat of seats.values()) {
      const { state } = seat;
      if (seat.bot || !state.alive) continue;
      const head: Vec3 = [state.x, state.y + 1.6, state.z];
      const seen = living.some((bot) => canSee(level, eyePosition(bot.state), head));
      const calm = !busy && !seen && state.onGround;
      seat.calmTicks = calm ? (seat.calmTicks ?? 0) + bots.senses.thinkEveryTicks : 0;
      if (seat.calmTicks < secondsToTicks(calmSeconds)) continue;
      const carrier = carrierOf(state);
      if (carrier) {
        const pose = carrier.pose();
        seat.checkpoint = { position: toLocal(pose, [state.x, state.y, state.z]), yaw: wrapAngle(state.yaw - pose.yaw), carrier };
      } else if (runs.every((run) => run.safe?.(state) ?? true)) {
        seat.checkpoint = { position: [state.x, state.y, state.z], yaw: state.yaw };
      }
    }
  }

  /** The walk distances to the target zone. Undefined in a level without a target zone. */
  function distancesToTarget(): Float32Array | undefined {
    const zone = level.targets?.[0];
    if (!zone) return undefined;
    goalDistances ??= world.nav.distancesTo(
      nearNode(world.nav, { x: (zone.min[0] + zone.max[0]) / 2, y: zone.min[1], z: (zone.min[2] + zone.max[2]) / 2 }),
    );
    return goalDistances;
  }

  const cleanupWaits = () => runs.some((run) => run.pausesCleanup?.() === true);

  /** Starts the clean-up phase, and sends the missed guards to the players (`CleanupRules`). */
  function cleanUp(rules: CleanupRules): void {
    const guards = [...seats.values()].filter((seat) => seat.bot);
    const humans = [...seats.values()].filter((seat) => !seat.bot && seat.state.alive).map((seat) => seat.state);
    if (guards.length === 0) return;
    if (cleanupWaits()) {
      actionTick = tick;
      return;
    }
    const goal = distancesToTarget();
    for (const human of humans) {
      const node = nearNode(world.nav, human);
      if (goal && node >= 0) progress = Math.min(progress, goal[node]!);
      reachedTarget ||= (level.targets ?? []).some((zone) => inside(zone, [human.x, human.y, human.z]));
    }
    const living = guards.filter((seat) => seat.state.alive);
    cleanup ||= reachedTarget || (living.length <= rules.guards && living.length < guards.length);
    sent = sent.filter((id) => seats.get(id)?.state.alive);
    const quiet = tick - actionTick >= secondsToTicks(cleanup ? rules.quietSeconds : rules.lostSeconds);
    const more = quiet && sent.length < rules.hunters;
    if (won || (!more && sent.length === 0)) return;

    const passed = ({ post }: Seat) => {
      if (reachedTarget || !goal || !post) return true;
      const node = nearNode(world.nav, { x: post.position[0], y: post.position[1], z: post.position[2] });
      return node < 0 || goal[node]! > progress + rules.passedMeters;
    };
    const missed = living.filter((seat) => sent.includes(seat.state.id) || (more && passed(seat)));
    if (missed.length === 0 || humans.length === 0) return;
    const routes = humans.map((human) => {
      const node = nearNode(world.nav, human);
      const route: HuntRoute = { place: node >= 0 ? world.nav.position(node) : human, distances: world.nav.distancesTo(node) };
      return { target: human.id, route };
    });
    // Each guard takes the nearest player. A guard without a path to a player stays. The red mark shows it.
    const choices = missed.flatMap((seat) => {
      const node = nearNode(world.nav, seat.state);
      const ways = routes
        .map(({ target, route }) => ({ seat, target, route, meters: node >= 0 ? route.distances[node]! : Infinity }))
        .filter(({ meters }) => Number.isFinite(meters));
      return ways.length === 0 ? [] : [ways.reduce((best, way) => (way.meters < best.meters ? way : best))];
    });
    // A hunter goes on until it is down. One more guard starts, the nearest one. Then it must be quiet again.
    const next = choices.filter(({ seat }) => !sent.includes(seat.state.id)).sort((a, b) => a.meters - b.meters)[0];
    if (next) {
      sent.push(next.seat.state.id);
      actionTick = tick;
    }
    for (const { seat, target, route } of choices) if (sent.includes(seat.state.id)) seat.bot!.track(target, route, world);
  }

  function senseEvents(): void {
    for (const event of events) {
      if (event.type === "shot") {
        actionTick = tick;
        const shooter = seats.get(event.player)?.state;
        if (!shooter) continue;
        for (const seat of seats.values()) {
          if (seat.bot && seat.state.alive && seat.state.id !== shooter.id) seat.bot.hearShot(seat.state, shooter, world);
        }
      } else if (event.type === "hit") {
        const victim = seats.get(event.victim);
        const attacker = seats.get(event.attacker)?.state;
        if (victim?.bot && victim.state.alive && attacker) victim.bot.hurt(victim.state, attacker, world);
      }
    }
    // Humans make noise: a splash in water (walk or run), or running steps on dry ground. Bots and crouched players
    // are silent.
    const splashTicks = secondsToTicks(bots.senses.splashEverySeconds);
    for (const seat of seats.values()) {
      if (seat.bot) continue;
      const splash = splashing(seat.state, level);
      if (!splash && !stamping(seat.state, level)) continue;
      if (seat.splashTick !== undefined && tick - seat.splashTick < splashTicks) continue;
      seat.splashTick = tick;
      for (const listener of seats.values()) {
        if (!listener.bot || !listener.state.alive) continue;
        if (splash) listener.bot.hearSplash(listener.state, seat.state, world);
        else listener.bot.hearSteps(listener.state, seat.state, world);
      }
    }
    for (const { from, target, place } of shouts) {
      for (const seat of seats.values()) {
        if (!seat.bot || !seat.state.alive || seat.state.id === from.id) continue;
        const distance = Math.hypot(seat.state.x - from.x, seat.state.z - from.z);
        if (distance <= bots.senses.shoutMeters) seat.bot.alarm(target, place, world);
      }
    }
    shouts.length = 0;
  }

  function regenerate(seat: Seat): void {
    const rule = options.regenerate;
    const { state } = seat;
    if (!rule || !state.alive) return;
    if (seat.hurtTick !== undefined && tick - seat.hurtTick < secondsToTicks(rule.afterSeconds)) return;
    const most = getCharacter(state.character).health * (rule.upToShare ?? 1);
    if (state.health < most) state.health = Math.min(most, state.health + rule.healthPerSecond * TICK_SECONDS);
  }

  function run(seat: Seat, input: PlayerInput): void {
    const { range } = getWeapon(seat.state.weapon);
    const aimsAtEnemy: AimTest = (eye, direction) => aimsAtTarget(level, targetsAt(input.viewTick, seat.state.id), eye, direction, range);
    const charged = seat.state.chargeTicks ?? 0;
    // Players are solid for each other. The guards make room (`separateBots`), and the actors of a scene follow their marks.
    const solid = seat.bot || seat.staging ? [] : [...seats.values()].filter((other) => other !== seat && !other.bot && !other.staging && other.state.alive).map(({ state }) => state);
    // Before the step: the press that fires the last shot does not also strike.
    const dry = isDry(seat.state);
    if (stepPlayer(seat.state, input, level, aimsAtEnemy, solid)) fire(seat.state, input.viewTick);
    const tool = getWeapon(seat.state.weapon);
    if (tool.hold && input.fire && !seat.bot && seat.state.alive && !seat.state.lowered && seat.state.cooldownTicks === 0) workInAim(seat.state, TICK_SECONDS, aimDirection(seat.state));
    if (charged === 0 && (seat.state.chargeTicks ?? 0) > 0) events.push({ type: "charge", player: seat.state.id });
    drown(seat.state);
    if (!seat.bot) {
      if (input.interact && !seat.interactHeld) interact(seat.state);
      seat.interactHeld = input.interact === true;
      if (seat.state.meleeTicks > 0) seat.state.meleeTicks -= 1;
      for (const run of runs) run.input?.(seat, input);
      const swings = (input.melee && !seat.meleeHeld) || (input.fire && !seat.fireHeld && (dry || whacks(seat.state)));
      if (swings && startMelee(seat.state)) seat.strikeTick = tick + secondsToTicks(meleeTuning.strikeSeconds ?? 0);
      if (seat.strikeTick !== undefined && tick >= seat.strikeTick) {
        delete seat.strikeTick;
        strike(seat.state, input.viewTick);
      }
      seat.meleeHeld = input.melee === true;
      seat.fireHeld = input.fire;
      if (input.heal && !seat.healHeld) useSupply(seat.state);
      seat.healHeld = input.heal === true;
    }
  }

  /**
   * A melee swing with the weapon in the hand: the damage and hit reaction of a body hit of that weapon. It needs no
   * ammo, works during a reload and does not stop it. It hits the nearest enemy in reach and in the arc, with a free
   * line from the eye. Without such an enemy, a swing toward a protected person (`npcs.ts`) is blocked, with
   * the message of a blocked shot. Guards do not hear a swing: only the victim feels it. From behind, it takes an enemy
   * down that has noticed nobody (`takedown` in weapons.json).
   */
  function startMelee(state: PlayerState): boolean {
    if (!state.alive || state.lowered || state.meleeTicks > 0) return false;
    state.meleeTicks = secondsToTicks(meleeTuning.cooldownSeconds);
    state.cooldownTicks = Math.max(state.cooldownTicks, secondsToTicks(meleeTuning.recoverSeconds));
    state.meleeCount += 1;
    return true;
  }

  /**
   * The trigger strikes with a tool in the hand that has a `meleeDamage`, for example a wrench. It does not strike at a
   * thing that the player can work on or use.
   */
  function whacks(state: PlayerState): boolean {
    const tool = getWeapon(state.weapon);
    if (!tool.hold || tool.meleeDamage === undefined) return false;
    const near = [objectInAim(level, objects, tool, aimOrigin(state, level), aimDirection(state)), objectInReach(base, objects, state)];
    return !near.some((index) => index !== undefined && objectReady(base, objects, index));
  }

  /** The weapon in the hand has no ammo at all: the trigger strikes with it. */
  function isDry(state: PlayerState): boolean {
    return !getWeapon(state.weapon).hold && state.ammo === 0 && reserveOf(state, state.weapon) === 0;
  }

  /** The melee swing lands. */
  function strike(state: PlayerState, viewTick: number): void {
    if (!state.alive) return;
    const eye = eyePosition(state);
    let victim: { target: Target; point: Vec3; distance: number } | undefined;
    for (const target of targetsAt(viewTick, state.id)) {
      if (!inSwing(state, target)) continue;
      const distance = Math.hypot(target.x - state.x, target.z - state.z);
      // The chest of the target: halfway up the standing eye height. A wall between the eyes and the chest stops the swing.
      const point: Vec3 = [target.x, target.y + eyeHeight(target.crouch) * 0.65, target.z];
      const to: Vec3 = [point[0] - eye[0], point[1] - eye[1], point[2] - eye[2]];
      const length = Math.hypot(...to);
      if (length > 1e-6 && raycastLevel(level, eye, [to[0] / length, to[1] / length, to[2] / length], length) !== undefined) continue;
      if (!victim || distance < victim.distance) victim = { target, point, distance };
    }
    const hit = victim && seats.get(victim.target.id)?.state;
    events.push({ type: "melee", player: state.id, hit: hit !== undefined });
    if (hit) {
      if (seats.get(hit.id)?.bot?.mode === "guard" && isBehind(state, victim!.target)) hurt(state, hit, "body", hit.health, victim!.point, { melee: true, takedown: true });
      else applyHit(state, hit, "body", victim!.point, 0, true);
      return;
    }
    const blocked = state.versus ? undefined : shotAtNpc(level, state.character, eye, directionFrom(state.yaw, state.pitch), meleeTuning.reachMeters);
    if (blocked) {
      state.blockedShots += 1;
      state.blockedBy = blocked;
    }
  }

  /**
   * `interact` uses the first of these: the object in reach (`objectInReach`), then the rule modules (`module.ts`), then
   * the item in reach (`itemInReach`).
   */
  function interact(state: PlayerState): void {
    if (!state.alive) return;
    const object = objectInReach(base, objects, state);
    if (object !== undefined && objectReady(base, objects, object)) {
      if (tick < (pauses.get(object) ?? 0)) return;
      pauses.set(object, tick + secondsToTicks(objectKind(levelObjects(base)[object]!.kind).pauseSeconds ?? 0));
      work(state, object, 1);
      return;
    }
    if (runs.some((run) => run.interact?.(state))) return;
    const offer = itemInReach(items, state);
    if (!offer) return;
    if (offer.action === "take") {
      take(state, offer.item, offer.weapon);
    } else if (offer.item.kind !== "crate") {
      for (const run of runs) run.useItem?.(state, offer.item);
    } else {
      offer.item.phase = "rolling";
      offer.item.opener = state.id;
      offer.item.until = tick + secondsToTicks(pickups.luckyCrate.rollSeconds);
    }
  }

  function addBot(id: number, enemy: LevelEnemy): void {
    if (seats.has(id)) throw new Error(`The player ${id} is already in the match.`);
    // Each guard gets a random skin of its character.
    // A few guards get a stronger rank variant instead (`spawnEvery`).
    const skin = guardCharacter(enemy.character, hash01(id, 3079), hash01(id, 7919));
    const character = getCharacter(skin);
    const state = newPlayerState(id, skin, character.weapon);
    spawn(state, enemy);
    state.health = rankHealth(bots, character);
    const bot = createBotBrain(id, enemy, guardTuning(enemy, character));
    seats.set(id, { state, bot, post: enemy, queue: [], lastInput: neutralInput(state.yaw), acknowledged: 0, idleTicks: 0 });
  }

  return {
    level: base,
    tick: () => tick,
    addPlayer(id, weaponId, character = DEFAULT_CHARACTER, staging, costume) {
      const weapon = weaponId ?? getCharacter(character).weapon;
      getWeapon(weapon);
      if (seats.has(id)) throw new Error(`The player ${id} is already in the match.`);
      for (const run of runs) run.beforeJoin?.();
      const state = newPlayerState(id, character, weapon);
      if (!options.endlessAmmo) state.reserves = {};
      if (costume) state.costume = costume;
      const carry = Math.min(MAX_SLOTS, options.carry ?? DEFAULT_CARRY);
      if (carry > 1) {
        state.carry = carry;
        state.tools = [...new Set([weapon, ...(getCharacter(character).tools ?? [])])].slice(0, carry).map(fullTool);
      }
      spawn(state, staging?.at);
      const seat: Seat = { state, queue: [], lastInput: neutralInput(state.yaw), acknowledged: 0, idleTicks: 0, ...(staging ? { staging } : {}) };
      seats.set(id, seat);
      for (const run of runs) run.joined?.(seat);
    },
    addBot,
    isBot: (id) => seats.get(id)?.bot !== undefined,
    botMode: (id) => seats.get(id)?.bot?.mode,
    act: (id) => firstOf(runs, (run) => run.act?.(id)),
    won: () => won,
    cleanup: () => (cleanup && !cleanupWaits() ? { hunting: sent.length } : undefined),
    resetMission() {
      won = false;
      cleanup = false;
      sent = [];
      actionTick = tick;
      reachedTarget = false;
      progress = Infinity;
      objects = newObjects(base);
      lastDoer = undefined;
      placeObjects();
      rockets = [];
      // A new mission starts with the weapon items of the level.
      items = startItems();
      pauses.clear();
      for (const seat of seats.values()) {
        delete seat.checkpoint;
        delete seat.state.supplies;
        if (seat.state.reserves) seat.state.reserves = {};
        refillReserves(seat.state);
      }
      for (const run of runs) run.reset?.();
    },
    resetBots() {
      for (const run of runs) run.restart?.();
      fireTokens.clear();
      hunters.clear();
      lastShots.clear();
      shouts.length = 0;
      // The clean-up phase goes on, but the hunt starts again from the quiet time.
      sent = [];
      actionTick = tick;
      for (const [id, seat] of seats) {
        if (!seat.bot || !seat.post || !seat.state.alive) continue;
        spawn(seat.state, seat.post);
        const character = getCharacter(seat.state.character);
        seat.state.health = rankHealth(bots, character);
        seats.set(id, { ...seat, bot: createBotBrain(id, seat.post, guardTuning(seat.post, character)), queue: [], hurtTick: undefined });
      }
      for (const run of runs) run.restarted?.();
    },
    checkpoint: (id) => seats.get(id)?.checkpoint,
    setWeapon(id, weapon) {
      const state = seats.get(id)?.state;
      if (!state || state.weapon === weapon) return;
      const slot = state.tools?.findIndex((tool) => tool.weapon === weapon) ?? -1;
      if (slot >= 0) selectTool(state, slot);
      else setHand(state, fullTool(weapon));
    },
    retire: (id) => void retired.add(id),
    setTruce: (on) => void (truce = on),
    removePlayer(id) {
      protectedUntil.delete(id);
      retired.delete(id);
      seats.delete(id);
    },
    queueInput(id, input) {
      const seat = seats.get(id);
      if (!seat) return;
      const newest = seat.queue.at(-1)?.sequence ?? seat.acknowledged;
      if (input.sequence <= newest) return;
      seat.queue.push(input);
      if (seat.queue.length > tuning.inputQueueLimit) seat.queue.shift();
    },
    step() {
      tick += 1;
      for (const run of runs) run.beforePlayers?.();
      for (const seat of seats.values()) {
        if (seat.bot) {
          // A bot thinks and acts in the same tick. A dead bot stays down. It turns to its lying yaw while it falls.
          if (seat.state.alive) run(seat, seat.bot.think(seat.state, world));
          else if (seat.goneTick !== undefined && tick >= seat.goneTick) seats.delete(seat.state.id);
          else if (seat.lying !== undefined) settleBody(seat.state, seat.lying);
          continue;
        }
        if (!seat.state.alive && !seat.staging?.staysDown && !retired.has(seat.state.id)) {
          seat.state.respawnTicks -= 1;
          if (seat.state.respawnTicks <= 0) {
            seat.thrown = false;
            spawn(seat.state);
          }
        }
        if (seat.thrown) flyBack(seat.state);
        regenerate(seat);
        // Two inputs in one tick shorten a long queue. One player cannot run faster than this limit.
        const count = seat.queue.length > tuning.inputQueueTarget ? 2 : 1;
        const inputs = seat.queue.splice(0, count);
        for (const input of inputs) {
          run(seat, input);
          seat.lastInput = input;
          seat.acknowledged = input.sequence;
        }
        touchRestore(seat.state);
        touchAmmo(seat.state);
        seat.idleTicks = inputs.length > 0 ? 0 : seat.idleTicks + 1;
        // A player without input (for example a hidden tab) still falls and stops.
        if (seat.idleTicks > idleTicks) {
          // No news from the player, for example because the picture hangs. A button that is still down after it is no new press.
          const { fireHeld = false, meleeHeld = false, interactHeld = false, healHeld = false } = seat;
          run(seat, { ...neutralInput(seat.state.yaw), pitch: seat.state.pitch, crouch: seat.lastInput.crouch });
          Object.assign(seat, { fireHeld, meleeHeld, interactHeld, healHeld });
        }
      }
      runTimers();
      moveRockets();
      separateBots();
      for (const run of runs) run.afterPlayers?.();
      updateItems();
      checkGoals();
      if (options.checkpoints && tick % bots.senses.thinkEveryTicks === 0) saveCheckpoints(options.checkpoints.calmSeconds);
      if (options.cleanup && tick % secondsToTicks(options.cleanup.trackSeconds) === 0) cleanUp(options.cleanup);
      const frame = new Map<number, Target>();
      for (const { state } of seats.values()) {
        // A dead player leaves no entry. A late shot then cannot hit a new life at the old place.
        if (!state.alive) continue;
        const { id, character, x, y, z, yaw, crouch } = state;
        frame.set(id, { id, character, x, y, z, yaw, crouch });
      }
      history.set(tick, frame);
      history.delete(tick - rewindTicks - 2);
      senseEvents();
      const result = events;
      events = [];
      return result;
    },
    players: () => [...seats.values()].map((seat) => seat.state),
    items: () => items,
    extras: () => Object.assign({}, ...runs.map((run) => run.state?.())) as ModuleState,
    gotAway: () => firstOf(runs, (run) => run.gotAway?.()),
    objects: () => objects,
    acknowledged: (id) => seats.get(id)?.acknowledged ?? 0,
  };
}
