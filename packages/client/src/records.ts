import game from "@game/data/game.json" with { type: "json" };
import targetData from "@game/data/view/targetTimes.json" with { type: "json" };

/** The browser keeps the data of each game under its own name (`storage` in game.json). */
const STORAGE_KEY = `${game.storage}.records.v1`;
const VERSION = 1;

/** The best mission times in seconds, by mission id and difficulty. */
export type Records = Readonly<Record<string, Readonly<Record<string, number>>>>;

/** A finished mission next to the best time and the target time. */
export interface RunRecord {
  /** The best time after this run. */
  readonly best: number;
  /** This run is faster than all runs before it. The first run is a record too. */
  readonly isRecord: boolean;
  /** Undefined for a mission without a target time. */
  readonly target: number | undefined;
  readonly targetBeaten: boolean;
  /** The first finish of this mission, on any difficulty. */
  readonly newMission: boolean;
  /** The number of different missions that are finished after this run. */
  readonly missions: number;
}

export function targetTime(mission: string, difficulty: string): number | undefined {
  const missions: Readonly<Record<string, Readonly<Record<string, number>>>> = targetData.missions;
  return missions[mission]?.[difficulty];
}

/** Compares a run with the saved times. Gives the result and the new saved times. */
export function judgeRun(records: Records, mission: string, difficulty: string, seconds: number): { run: RunRecord; records: Records } {
  const before = records[mission]?.[difficulty];
  const isRecord = before === undefined || seconds < before;
  const best = isRecord ? seconds : before;
  const target = targetTime(mission, difficulty);
  const newMission = records[mission] === undefined;
  return {
    run: { best, isRecord, target, targetBeaten: target !== undefined && seconds <= target, newMission, missions: Object.keys(records).length + (newMission ? 1 : 0) },
    records: isRecord ? { ...records, [mission]: { ...records[mission], [difficulty]: seconds } } : records,
  };
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Reads the saved times. A bad entry is left out. */
export function loadRecords(): Records {
  let saved: unknown;
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
  } catch (error) {
    console.warn("The saved best times are not readable.", error);
  }
  const best = isObject(saved) && isObject(saved["best"]) ? saved["best"] : {};
  return Object.fromEntries(
    Object.entries(best)
      .filter((entry): entry is [string, Record<string, unknown>] => isObject(entry[1]))
      .map(([mission, times]) => [
        mission,
        Object.fromEntries(Object.entries(times).filter((entry): entry is [string, number] => typeof entry[1] === "number" && Number.isFinite(entry[1]) && entry[1] > 0)),
      ]),
  );
}

/** Gives `false` when the browser refuses the storage (a private window). */
export function saveRecords(records: Records): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: VERSION, best: records }));
    return true;
  } catch (error) {
    console.warn("The browser did not save the best time.", error);
    return false;
  }
}
