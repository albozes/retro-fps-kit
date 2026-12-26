// The sounds of the objects of a level (doors, machines, levers). The client compares two states of the objects, so a
// door that opens by itself or by another player sounds too.
import { levelObjects, objectKind } from "@kit/sim";
import type { Level, ObjectState } from "@kit/sim";

/** `objects` in `sfx.json`, for each kind. use: each press on it. done: it is ready, opens or starts. */
export interface ObjectSound {
  readonly use?: string;
  readonly done?: string;
  readonly volume: number;
}

export interface ObjectCue {
  readonly group: string;
  readonly volume: number;
  /** The middle of the object. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export function objectCues(level: Level, before: readonly ObjectState[], after: readonly ObjectState[], sounds: Readonly<Record<string, ObjectSound | undefined>>): ObjectCue[] {
  return levelObjects(level).flatMap(({ kind, min, max }, index) => {
    const [old, now, sound] = [before[index], after[index], sounds[kind]];
    if (!old || !now || !sound) return [];
    const used = objectKind(kind).accepts === "operate" && now.work > old.work;
    const groups = [used ? sound.use : undefined, now.done && !old.done ? sound.done : undefined];
    const place = { x: (min[0] + max[0]) / 2, y: (min[1] + max[1]) / 2, z: (min[2] + max[2]) / 2 };
    return groups.flatMap((group) => (group ? [{ group, volume: sound.volume, ...place }] : []));
  });
}
