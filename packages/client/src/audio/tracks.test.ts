import { describe, expect, test } from "vitest";
import { groupTracks, pickTrack } from "./tracks.ts";

describe("groupTracks", () => {
  const groups = groupTracks({
    "../../../../art/music/cave-2.mp3": "/assets/cave-2-b.mp3",
    "../../../../art/music/main-theme.mp3": "/assets/main-theme-a.mp3",
    "../../../../art/music/cave-1.mp3": "/assets/cave-1-a.mp3",
    "../../../../art/music/romance.mp3": "/assets/romance-a.mp3",
  });

  test("numbered files are alternatives of one group", () => {
    expect(groups.get("cave")?.map((track) => track.name)).toEqual(["cave-1", "cave-2"]);
    expect(groups.get("cave")?.[1]?.url).toBe("/assets/cave-2-b.mp3");
  });

  test("a name with a dash and no number is its own group", () => {
    expect(groups.get("main-theme")?.map((track) => track.name)).toEqual(["main-theme"]);
    expect(groups.get("romance")?.length).toBe(1);
    expect([...groups.keys()].sort()).toEqual(["cave", "main-theme", "romance"]);
  });

  test("a file that is not an mp3 file is an error", () => {
    expect(() => groupTracks({ "../music/notes.txt": "/notes.txt" })).toThrow();
  });
});

describe("pickTrack", () => {
  const tracks = groupTracks({ "a/cave-1.mp3": "1", "a/cave-2.mp3": "2" }).get("cave")!;

  test("the random number selects the alternative", () => {
    expect(pickTrack(tracks, () => 0).name).toBe("cave-1");
    expect(pickTrack(tracks, () => 0.49).name).toBe("cave-1");
    expect(pickTrack(tracks, () => 0.5).name).toBe("cave-2");
    expect(pickTrack(tracks, () => 0.999999).name).toBe("cave-2");
  });

  test("an empty group is an error", () => {
    expect(() => pickTrack([], () => 0)).toThrow();
  });
});
