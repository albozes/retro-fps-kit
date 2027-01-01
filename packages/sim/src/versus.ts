// The rules of a multiplayer match: players against players, with a score and a clock. Values: `data/versus.json`.
// The match host feeds the events of each tick into `createVersus`. The snapshot carries `VersusState`.
import { hasDifficulty } from "./bot.ts";
import { getWeapon, hasWeapon } from "./catalog.ts";
import versusData from "@game/data/versus.json" with { type: "json" };
import { TICK_RATE, TICK_SECONDS, secondsToTicks } from "./fixedClock.ts";
import type { Vec3 } from "./math.ts";
import type { GameEvent, Simulation, SimulationOptions } from "./simulation.ts";

/** knockouts: most knockouts. film: the seconds with the film in the hands. ladder: a weapon for each step. lives: the last one with a life. mission: one team wins a mission. */
export type VersusGoal = "knockouts" | "film" | "ladder" | "lives" | "mission";

export interface VersusRules {
  readonly goal: VersusGoal;
  /** The score that ends the match. 0: only the clock (or the goal itself) ends it. */
  readonly target: number;
  readonly lives?: number;
}

/** What the leader of a room picks for a match. */
export interface VersusSetup {
  readonly mode: string;
  readonly level: string;
  readonly minutes: number;
  /** "own": each player brings the picked weapon. A weapon id: this weapon for all, and no other weapons on the map. */
  readonly weapons: string;
  /** Each hit takes a player down. */
  readonly oneHit: boolean;
  /** The switches of the game (`switches` in versus.json), by id. The rule modules read them. */
  readonly switches: Readonly<Record<string, boolean>>;
  /** Only a mission has guards: a difficulty id of bots.json. */
  readonly difficulty: string;
}

export interface VersusScore {
  readonly id: number;
  readonly name: string;
  /** What the mode counts: knockouts, seconds with the film, steps of the ladder, lives or points. */
  score: number;
  knockouts: number;
  downs: number;
  heads: number;
  melees: number;
  shots: number;
  drowned: number;
  /** The mission goals that this player finished. */
  goals: number;
  /** The points that the rule modules gave (event `points`). They are part of `score`. */
  bonus: number;
}

export interface VersusState {
  readonly mode: string;
  readonly over: boolean;
  /** A mission has no clock. */
  readonly secondsLeft?: number;
  /** All players are one team (the goal `mission`). */
  readonly team?: true;
  /** The best player first. */
  readonly scores: readonly Readonly<VersusScore>[];
  /** Only after the end. More than one player: a draw. */
  readonly winners?: readonly number[];
  /** The roll of film: on the floor at `position`, or in the hands of `holder`. */
  readonly film?: { readonly position: Vec3; readonly holder?: number };
}

export interface Versus {
  /** Adds a player. It gives the weapon that the player starts with. */
  join(id: number, name: string | undefined, weapon: string | undefined): string | undefined;
  leave(id: number): void;
  step(events: readonly GameEvent[]): void;
  state(): VersusState;
}

const modes = versusData.modes as Readonly<Record<string, VersusRules>>;
const levels = versusData.levels as unknown as Readonly<Record<string, { readonly spawns: readonly { readonly position: Vec3; readonly yaw: number }[]; readonly film: Vec3 }>>;
const { ladder, film: filmTuning, missionPoints } = versusData;

for (const id of ladder) if (!hasWeapon(id)) throw new Error(`versus.json: the ladder has the unknown weapon "${id}".`);

export const versusModes = Object.keys(modes);
export const versusLevels = Object.keys(levels);
/** The switches that the game adds to the rules of a match, each with the label of its check box. */
export const versusSwitches: readonly { readonly id: string; readonly label: string }[] = versusData.switches;
export const versusMinutes: readonly number[] = versusData.minutes;
export const versusDefaults: VersusSetup = versusData.defaults;
export const versusLadderSteps = ladder.length;
export const NAME_LENGTH = versusData.nameLength;

/** Tells if all players of a mode are one team in a mission. */
export function isTeamMode(mode: string): boolean {
  return modes[mode]?.goal === "mission";
}

/** The rules of a mode, for its description. */
export function versusModeRules(mode: string): VersusRules {
  const rules = modes[mode];
  if (!rules) throw new Error(`The multiplayer mode "${mode}" does not exist.`);
  return rules;
}

/** Checks the rules that a client sends. A client is not trusted. */
export function checkSetup(value: unknown): VersusSetup | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { mode, level, minutes, weapons, oneHit, switches, difficulty } = value as Record<string, unknown>;
  if (typeof mode !== "string" || !Object.hasOwn(modes, mode)) return undefined;
  if (typeof level !== "string" || !Object.hasOwn(levels, level)) return undefined;
  if (typeof minutes !== "number" || !versusMinutes.includes(minutes)) return undefined;
  if (typeof weapons !== "string" || (weapons !== "own" && (!hasWeapon(weapons) || getWeapon(weapons).ladderOnly))) return undefined;
  if (typeof oneHit !== "boolean" || typeof switches !== "object" || switches === null) return undefined;
  const picked = versusSwitches.map(({ id }) => [id, (switches as Record<string, unknown>)[id]] as const);
  if (!picked.every((entry): entry is readonly [string, boolean] => typeof entry[1] === "boolean")) return undefined;
  if (typeof difficulty !== "string" || !hasDifficulty(difficulty)) return undefined;
  return { mode, level, minutes, weapons, oneHit, switches: Object.fromEntries(picked), difficulty };
}

/** The points of one match for the scoreboard of the room. They mean the same in each mode. */
export function roomPoints(versus: VersusState, id: number): { readonly points: number; readonly won: boolean } {
  const entry = versus.scores.find((score) => score.id === id);
  const won = versus.winners?.includes(id) ?? false;
  if (!entry) return { points: 0, won };
  // The score of a team mission is in points already.
  return { points: versus.team ? entry.score : entry.knockouts * missionPoints.guard + (won ? missionPoints.goal : 0), won };
}

/** A player name: printable, without extra spaces, cut to the length limit. Undefined: not a text. */
export function cleanName(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 200) return undefined;
  const text = value.replace(/[\p{C}\p{Z}]+/gu, " ").trim();
  return [...text].slice(0, NAME_LENGTH).join("").trim();
}

/** The options of the simulation for a setup. */
/** `seed` (0 to 1) picks the first spawns, so two matches do not start at the same places. */
export function versusSimulation(setup: VersusSetup, seed = Math.random()): NonNullable<SimulationOptions["versus"]> {
  return {
    spawns: levels[setup.level]!.spawns,
    seed,
    nearMeters: versusData.nearMeters,
    protectSeconds: versusData.protectSeconds,
    oneHit: setup.oneHit,
    items: setup.weapons === "own" && modes[setup.mode]!.goal !== "ladder",
  };
}

export function createVersus(setup: VersusSetup, simulation: Simulation): Versus {
  const rules = modes[setup.mode]!;
  const team = isTeamMode(setup.mode);
  const scores = new Map<number, VersusScore>();
  /** The players who held a place in this match, also after they left. */
  let joined = 0;
  let ticksLeft = setup.minutes * 60 * TICK_RATE;
  let winners: number[] | undefined;
  const home = levels[setup.level]!.film;
  let film: { position: Vec3; holder?: number; freeAt: number; movedAt: number } | undefined =
    rules.goal === "film" ? { position: home, freeAt: 0, movedAt: 0 } : undefined;

  const ranked = () => [...scores.values()].sort((a, b) => b.score - a.score || b.knockouts - a.knockouts || a.downs - b.downs || a.id - b.id);

  function finish(): void {
    if (winners) return;
    const [first] = ranked();
    winners = first ? ranked().filter((entry) => entry.score === first.score && entry.knockouts === first.knockouts).map(({ id }) => id) : [];
    // A knockout of the last tick does not hurt anybody any more.
    simulation.setTruce(true);
  }

  function goDown(id: number, by: VersusScore | undefined): void {
    const entry = scores.get(id);
    if (!entry) return;
    entry.downs += 1;
    if (rules.goal === "lives") {
      entry.score = Math.max(0, entry.score - 1);
      if (entry.score === 0) simulation.retire(id);
    }
    if (by && by !== entry) {
      by.knockouts += 1;
      if (rules.goal === "knockouts") by.score += 1;
      if (rules.goal === "ladder") {
        by.score += 1;
        const next = ladder[by.score];
        if (next === undefined) finish();
        else simulation.setWeapon(by.id, next);
      }
    }
  }

  /** The points of a mission: a guard counts for the player who took it down, a rule module can give more, and the goal ends the mission. */
  function scoreMission(event: GameEvent): void {
    if (event.type === "hit" && event.killed && !scores.has(event.victim)) {
      const by = scores.get(event.attacker);
      if (!by) return;
      by.knockouts += 1;
      by.score += missionPoints.guard;
    } else if (event.type === "points") {
      const by = scores.get(event.player);
      if (!by) return;
      by.bonus += event.points;
      by.score += event.points;
    } else if (event.type === "goal") {
      const by = scores.get(event.player);
      if (by) {
        by.goals += 1;
        by.score += missionPoints.goal;
      }
      finish();
    }
  }

  function moveFilm(tick: number): void {
    if (!film) return;
    const players = simulation.players();
    if (film.holder !== undefined) {
      const holder = players.find(({ id }) => id === film!.holder);
      if (holder?.alive) {
        film.position = [holder.x, holder.y, holder.z];
        film.movedAt = tick;
        const entry = scores.get(holder.id);
        if (entry) entry.score += TICK_SECONDS;
        return;
      }
      // Film that sinks is lost: it comes back at its first place.
      const water = simulation.level.deepWater;
      if (water !== undefined && film.position[1] < water) film.position = home;
      delete film.holder;
      film.freeAt = tick + secondsToTicks(filmTuning.dropWaitSeconds);
    }
    if (tick - film.movedAt > secondsToTicks(filmTuning.homeSeconds)) film.position = home;
    if (tick < film.freeAt) return;
    const [x, y, z] = film.position;
    let nearest = filmTuning.reachMeters;
    for (const player of players) {
      const distance = Math.hypot(player.x - x, player.z - z);
      if (!player.alive || Math.abs(player.y - y) > filmTuning.reachHeightMeters || distance >= nearest) continue;
      nearest = distance;
      film.holder = player.id;
    }
  }

  return {
    join(id, name, weapon) {
      joined += 1;
      // A late player starts with the lives of the weakest player, so waiting outside is no advantage.
      const lives = Math.min(rules.lives ?? 0, ...[...scores.values()].map(({ score }) => Math.max(1, score)));
      const score = rules.goal === "lives" ? lives : 0;
      scores.set(id, { id, name: name || `Player ${id}`, score, knockouts: 0, downs: 0, heads: 0, melees: 0, shots: 0, drowned: 0, goals: 0, bonus: 0 });
      if (rules.goal === "ladder") return ladder[0];
      if (!team && setup.weapons !== "own") return setup.weapons;
      return weapon !== undefined && hasWeapon(weapon) && getWeapon(weapon).ladderOnly ? undefined : weapon;
    },
    leave(id) {
      scores.delete(id);
    },
    step(events) {
      if (winners || scores.size === 0) return;
      for (const event of events) {
        if (event.type === "shot") {
          const entry = scores.get(event.player);
          if (entry) entry.shots += 1;
        } else if (event.type === "drown") {
          goDown(event.player, undefined);
          const entry = scores.get(event.player);
          if (entry) {
            entry.drowned += 1;
            if (rules.goal === "knockouts") entry.score -= 1;
          }
        } else if (event.type === "hit" && event.killed) {
          const by = scores.get(event.attacker);
          if (by && event.zone === "head") by.heads += 1;
          if (by && event.melee) by.melees += 1;
          goDown(event.victim, by);
        }
        if (team) scoreMission(event);
      }
      if (team) return;
      moveFilm(simulation.tick());
      ticksLeft -= 1;
      const best = ranked()[0]!.score;
      const standing = [...scores.values()].filter(({ score }) => score > 0).length;
      if (ticksLeft <= 0 || (rules.target > 0 && best >= rules.target)) finish();
      else if (rules.goal === "lives" && joined > 1 && standing < 2) finish();
    },
    state: () => ({
      mode: setup.mode,
      over: winners !== undefined,
      ...(team ? { team } : { secondsLeft: Math.max(0, Math.ceil(ticksLeft / TICK_RATE)) }),
      scores: ranked().map((entry) => ({ ...entry, score: Math.floor(entry.score) })),
      ...(winners ? { winners } : {}),
      ...(film ? { film: { position: film.position, ...(film.holder === undefined ? {} : { holder: film.holder }) } } : {}),
    }),
  };
}
