import modeData from "@game/data/modes.json" with { type: "json" };

/** The rules of a mode that the sim runs. The menu names of the modes are client data. */
export interface ModeRules {
  /** The level enemies (`SPAWN_ENEMY_` without `action`) join as bots when the first player joins. */
  readonly aiEnemies: boolean;
  /** When all players are down, the mission starts again: all bots come back at their posts. */
  readonly restartWhenAllPlayersDown: boolean;
  /** Players (not bots) get health back after some seconds without damage. Without it, no regeneration. */
  readonly regenerate?: Regeneration;
  /**
   * With `restartWhenAllPlayersDown`: the players respawn at their last calm place, the living bots go back to
   * their posts, and dead bots stay down. Without it, the mission starts from zero.
   */
  readonly checkpoints?: { readonly calmSeconds: number };
  /** The end of a mission with few guards left: the missed guards hunt the player (`CleanupRules`). */
  readonly cleanup?: CleanupRules;
  /** The players can win: the goals of the level apply (`goals.ts`), and those of the rule modules. */
  readonly mission?: boolean;
  /** All players are one team against the guards. */
  readonly team?: TeamRules;
  /** How many weapons and tools a player carries, 1 to 9 (`tools.ts`). Without it, `carry` of game.json. */
  readonly carry?: number;
  /** Reloads take nothing from the reserve, for example in a match of players against players. */
  readonly endlessAmmo?: boolean;
}

/** No friendly fire. A player starts and comes back beside a living teammate. */
export interface TeamRules {
  /** A player who is down comes back after this time. */
  readonly respawnSeconds: number;
  /** No damage after a spawn for this time, until the first shot. */
  readonly protectSeconds: number;
}

/**
 * The clean-up phase. It starts when only `guards` guards live (and one is down), or when a player enters a target zone.
 * The client then shows each living guard. The guards stay in their rooms, so the player can look for them.
 * When no shot falls for some time, a guard that the players passed starts to hunt them.
 */
export interface CleanupRules {
  readonly guards: number;
  /** At most this many guards hunt at a time. The nearest guard goes first. */
  readonly hunters: number;
  /** A guard is passed when its post is this much farther from the target zone than the best place of a player, in walk meters. */
  readonly passedMeters: number;
  /** In this phase, one more guard starts to hunt after each time this long without a shot. */
  readonly quietSeconds: number;
  /** The same before this phase, with more guards left: the player is lost or waits. */
  readonly lostSeconds: number;
  /** A hunter learns the place of the player again after this time. */
  readonly trackSeconds: number;
}

export interface Regeneration {
  /** Seconds without damage before the health comes back. */
  readonly afterSeconds: number;
  readonly healthPerSecond: number;
  /** It stops at this share of the full health, 0 to 1. Without it, 1. The rest needs a restoring item (`pickups.ts`). */
  readonly upToShare?: number;
}

/** A mode with `extends` has the rules of that mode and changes only the rules that it gives. */
export type ModeEntry = Partial<ModeRules> & { readonly extends?: string };
const entries = modeData.modes as Record<string, ModeEntry>;
const rulesOf = (entry: ModeEntry): ModeEntry => ({ ...(entry.extends === undefined ? {} : rulesOf(entries[entry.extends]!)), ...entry });
const modes = Object.fromEntries(Object.entries(entries).map(([id, entry]) => [id, rulesOf(entry) as ModeRules]));

/** "free": players only, no enemies (test rooms, walk-throughs). */
export const DEFAULT_MODE = modeData.default;

/** The mode in which one player plays a mission. */
export const MISSION_MODE = Object.keys(modes).find((id) => modes[id]!.mission && !modes[id]!.team);

export function hasMode(id: string): boolean {
  return Object.hasOwn(modes, id);
}

export function getMode(id: string): ModeRules {
  const mode = modes[id];
  if (!mode) throw new Error(`The mode "${id}" does not exist.`);
  return mode;
}
