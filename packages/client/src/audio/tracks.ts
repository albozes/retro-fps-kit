/** One music file. */
export interface Track {
  /** File name without the extension, for example `cave-2`. */
  readonly name: string;
  /** The group: the file name without the number at the end, for example `cave`. */
  readonly group: string;
  readonly url: string;
}

const FILE_NAME = /([^/]+)\.mp3$/;
const NUMBERED = /^(.+)-\d+$/;

/**
 * Sorts music files into groups by their names. `cave-1.mp3` and `cave-2.mp3` are the two alternatives of
 * the group `cave`. `main-theme.mp3` is the only track of the group `main-theme`.
 * `files` maps a path to the URL of the file, as `import.meta.glob` gives it.
 */
export function groupTracks(files: Readonly<Record<string, string>>): Map<string, Track[]> {
  const groups = new Map<string, Track[]>();
  for (const [path, url] of Object.entries(files).sort(([a], [b]) => a.localeCompare(b))) {
    const name = FILE_NAME.exec(path)?.[1];
    if (!name) throw new Error(`The music file "${path}" is not an mp3 file.`);
    const group = NUMBERED.exec(name)?.[1] ?? name;
    const list = groups.get(group) ?? [];
    list.push({ name, group, url });
    groups.set(group, list);
  }
  return groups;
}

/** Picks one track of a list. `random` gives a number from 0 to less than 1. */
export function pickTrack(tracks: readonly Track[], random: () => number): Track {
  const track = tracks[Math.min(tracks.length - 1, Math.floor(random() * tracks.length))];
  if (!track) throw new Error("The music group has no tracks.");
  return track;
}
