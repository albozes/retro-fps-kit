// The goals of a level (`Level.goals`): what the players must do to win the mission. All goals must be met. A place to
// reach counts only when all other goals are met, so it is the way out. A level without goals has no win, or a rule
// module gives the win (`Match.win`). The client uses the same functions for the line with the next goal.
import type { Level, LevelZone } from "./level.ts";
import type { Vec3 } from "./math.ts";
import { levelObjects, objectDone, objectKind } from "./objects.ts";
import type { ObjectState } from "./objects.ts";

export type LevelGoal = {
  /** The line that the player reads. */
  readonly text: string;
} & (
  | { /** All enemies are down. */ readonly type: "clear" }
  | { /** These objects are done (`objects.ts`). */ readonly type: "done"; readonly objects: readonly string[] }
  | { /** One player stands in the target zone with this name. */ readonly type: "reach"; readonly zone: string }
);

/** Tells if a point is in a zone. The border counts. */
export function inside(zone: Pick<LevelZone, "min" | "max">, point: Vec3): boolean {
  return [0, 1, 2].every((axis) => point[axis]! >= zone.min[axis]! - 0.01 && point[axis]! <= zone.max[axis]! + 0.01);
}

/** The first goal that is not met, in the order of the level, and a place to reach at the end. Undefined: all are met. */
export function nextGoal(level: Level, objects: readonly ObjectState[], enemies: number, players: readonly { readonly x: number; readonly y: number; readonly z: number }[]): LevelGoal | undefined {
  const goals = level.goals ?? [];
  const met = (goal: LevelGoal): boolean => {
    if (goal.type === "clear") return enemies === 0;
    if (goal.type === "done") return goal.objects.every((id) => objectDone(level, objects, id));
    const zone = level.targets?.find(({ name }) => name === goal.zone);
    return zone !== undefined && players.some(({ x, y, z }) => inside(zone, [x, y, z]));
  };
  return goals.find((goal) => goal.type !== "reach" && !met(goal)) ?? goals.find((goal) => !met(goal));
}

/** The time that the open object of a goal still takes, for a goal with `{seconds}` in its text. Undefined: it has none. */
export function goalSeconds(level: Level, goal: LevelGoal, objects: readonly ObjectState[]): number | undefined {
  if (goal.type !== "done" || !goal.text.includes("{seconds}")) return undefined;
  const open = levelObjects(level).findIndex(({ id }, index) => goal.objects.includes(id) && !objects[index]?.done);
  return open < 0 ? 0 : Math.ceil((objectKind(levelObjects(level)[open]!.kind).work ?? 0) - (objects[open]?.work ?? 0));
}

/** The line of a goal. `{done}` and `{all}` in it are the finished and all objects of the goal. `{seconds}`: the time that its open object still takes (`auto` with `work`). */
export function goalText(level: Level, goal: LevelGoal, objects: readonly ObjectState[]): string {
  if (goal.type !== "done") return goal.text;
  const done = goal.objects.filter((id) => objectDone(level, objects, id)).length;
  return goal.text.replace("{seconds}", String(goalSeconds(level, goal, objects) ?? 0)).replace("{done}", String(done)).replace("{all}", String(goal.objects.length));
}

/** The place of the next goal on a map: the first open object of the goal, or the middle of the zone. "Beat all enemies" has none. */
export function goalPlace(level: Level, goal: LevelGoal | undefined, objects: readonly ObjectState[]): { readonly x: number; readonly y: number; readonly z: number } | undefined {
  if (goal === undefined || goal.type === "clear") return undefined;
  const open = goal.type === "done" ? goal.objects.find((id) => !objectDone(level, objects, id)) : undefined;
  const place = goal.type === "reach" ? level.targets?.find(({ name }) => name === goal.zone) : levelObjects(level).find(({ id }) => id === open);
  return place && { x: (place.min[0] + place.max[0]) / 2, y: place.min[1], z: (place.min[2] + place.max[2]) / 2 };
}

/** Checks the goals of a level file. */
export function checkGoals(level: Level, fail: (problem: string) => never): void {
  if (level.goals !== undefined && !Array.isArray(level.goals)) fail("its goals are not a list");
  const ids = new Set(levelObjects(level).map(({ id }) => id));
  level.goals?.forEach((goal, index) => {
    if (typeof goal.text !== "string" || goal.text === "") fail(`goal ${index} has no text`);
    if (goal.type === "done") {
      if (!Array.isArray(goal.objects) || goal.objects.length === 0) fail(`goal ${index} has no objects`);
      for (const id of goal.objects) if (!ids.has(id)) fail(`goal ${index} has the unknown object "${id}"`);
    } else if (goal.type === "reach") {
      if (!level.targets?.some(({ name }) => name === goal.zone)) fail(`goal ${index} has the unknown target zone "${goal.zone}"`);
    } else if (goal.type !== "clear") fail(`goal ${index} has an unknown type`);
  });
}
