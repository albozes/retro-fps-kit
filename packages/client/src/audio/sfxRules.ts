import type { Track } from "./tracks.ts";

/**
 * Picks one clip of a group at random, but never the clip that played last.
 * A group with one clip has no other choice. `random` gives a number from 0 to less than 1.
 */
export function pickNext(clips: readonly Track[], last: string | undefined, random: () => number): Track {
  const others = clips.filter((clip) => clip.name !== last);
  const choice = others.length > 0 ? others : clips;
  const clip = choice[Math.min(choice.length - 1, Math.floor(random() * choice.length))];
  if (!clip) throw new Error("The sound group has no clips.");
  return clip;
}

/** The volume of a sound of another player: full near the listener, then it falls with the distance. */
export function distanceVolume(meters: number, fullVolumeMeters: number, minimumVolume: number): number {
  return Math.max(minimumVolume, Math.min(1, fullVolumeMeters / Math.max(meters, 0.001)));
}

/** The volume of a loop of the world: full near its place, then it falls with the distance to 0. */
export function loopVolume(meters: number, { volume, fullVolumeMeters, silentFromMeters }: { readonly volume: number; readonly fullVolumeMeters: number; readonly silentFromMeters: number }): number {
  const fade = Math.min(1, Math.max(0, (silentFromMeters - meters) / (silentFromMeters - fullVolumeMeters)));
  return volume * Math.min(1, fullVolumeMeters / Math.max(meters, 0.001)) * fade;
}

/** Finds the lucky crates that opened since the last call. A crate seen for the first time does not count. */
export function createCrateWatch<T extends { readonly id: number; readonly phase?: string }>(): (items: readonly T[]) => T[] {
  let before = new Map<number, string | undefined>();
  return (items) => {
    const opened = items.filter(({ id, phase }) => phase === "rolling" && before.has(id) && before.get(id) !== phase);
    before = new Map(items.map(({ id, phase }) => [id, phase]));
    return opened;
  };
}

/** Finds the players that started a reload since the last call. A player seen for the first time does not count. */
export function createReloadWatch(): (players: readonly { id: number; reloadTicks: number }[]) => number[] {
  let before = new Map<number, number>();
  return (players) => {
    const started = players.filter((p) => p.reloadTicks > 0 && before.get(p.id) === 0).map((p) => p.id);
    before = new Map(players.map((p) => [p.id, p.reloadTicks]));
    return started;
  };
}
