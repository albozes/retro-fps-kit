// The missions of the game: `game/data/view/adventures.json`. The front screen shows them, and the engine starts them.
import adventureData from "@game/data/view/adventures.json" with { type: "json" };
import type { RunRecord } from "./records.ts";
import type { Loadout } from "./ui/loadout.ts";

/** The mission of an adventure. */
export interface Mission {
  readonly id: string;
  /** The server runs the sim rules of this mode (`game/data/modes.json`). */
  readonly mode: string;
  readonly title: string;
  /** The level id (`game/data/levels`). */
  readonly level: string;
  /** The number of its picture on the mission page (`assets/ui/loading`). */
  readonly photo: number;
  readonly brief: string;
}

/** One mission of the front screens: a map with its own story. */
export interface Adventure {
  readonly id: string;
  readonly label: string;
  readonly coverText: string;
  readonly cover: string;
  readonly hudTheme: string;
  readonly mission: Mission;
}

/** The loadout, the level and the mode that the player joins with. */
export interface Choice extends Loadout {
  readonly level: string | undefined;
  /** The mode of the mission. */
  readonly mode: string | undefined;
}

export const adventures: readonly Adventure[] = adventureData.adventures;

/** The mission on a level. Undefined for a level without one, for example a test level. */
export function missionOf(levelId: string | undefined): Mission | undefined {
  return adventures.find(({ mission }) => mission.level === levelId)?.mission;
}

/** The id of the mission on a level, for the end screen and the records. */
export const missionIdOf = (levelId: string): string | undefined => missionOf(levelId)?.id;

/** "4:32" for 272 seconds. */
export function clockText(seconds: number): string {
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** The line over the facts: a record, a beaten target, or both. Undefined for a run with neither. */
export function recordText({ isRecord, targetBeaten }: Pick<RunRecord, "isRecord" | "targetBeaten">): string | undefined {
  if (isRecord) return targetBeaten ? "New record! Target beaten!" : "New record!";
  return targetBeaten ? "Target beaten!" : undefined;
}

/** The times of a mission on the front screen: "Best 1:32. Target 1:45". Undefined when there is nothing to show. */
export function timesText(best: number | undefined, target: number | undefined): string | undefined {
  const parts = [best === undefined ? undefined : `Best ${clockText(best)}`, target === undefined ? undefined : `Target ${clockText(target)}`];
  return parts.filter((part) => part !== undefined).join(". ") || undefined;
}
