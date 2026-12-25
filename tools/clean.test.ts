import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, expect, test } from "vitest";
import { findRemovals, KEEP_DAYS } from "./clean.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const now = Date.now();
let root = "";

afterEach(() => rmSync(root, { recursive: true, force: true }));

/** Makes a file with the given age in days. */
function file(path: string, ageDays: number): void {
  const full = join(root, path);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, "x");
  const time = new Date(now - ageDays * DAY_MS);
  utimesSync(full, time, time);
}

test("cleanup removes only old agent files and keeps the files of running test runs", () => {
  root = mkdtempSync(join(tmpdir(), "kit-clean-"));
  const deadPid = 999_999;
  const old = KEEP_DAYS + 1;

  file(`test-results/dist-${deadPid}/index.html`, 0);
  file(`test-results/dist-${process.pid}/index.html`, 0);
  file(`test-results/run-${deadPid}/trace.zip`, 2);
  file(`test-results/run-${deadPid + 1}/trace.zip`, 0.5);
  file("test-results/probe-old/out.json", old);
  file("test-results/probe-new/out.json", 1);
  file("test-results/.last-run.json", old);
  file("review/old-shots/a.png", old);
  file("review/mixed/old.png", old);
  file("review/mixed/new.png", 1);
  file("review/old.png", old);
  file("review/tests/old.png", old);
  file("review/tests/new.png", 1);
  file("review/cinema/old-film/clip.mp4", old);
  file("review/cinema/new-film/clip.mp4", 1);
  file("review/record/sheet.jpg", old);
  file("review/gone/other.jpg", old);
  file("marketing/teaser_v1_2026-01-01.mp4", old);
  file("docs/levels/level.md", 0);
  writeFileSync(join(root, "docs/levels/level.md"), "Sheet: `review/record/sheet.jpg`. Lost: `review/gone/sheet.jpg`.");
  file("art/blender/levels/level.blend1", old);
  file("art/blender/levels/new.blend1", 1);
  file("art/blender/levels/level.blend", old);

  const removals = findRemovals(root, now).map((removal) => `${removal.how} ${relative(root, removal.path)}`);

  expect(removals.sort()).toEqual(
    [
      `delete test-results/dist-${deadPid}`,
      `delete test-results/run-${deadPid}`,
      "delete test-results/probe-old",
      "trash review/old-shots",
      "trash review/old.png",
      "trash review/tests/old.png",
      "trash review/cinema/old-film",
      "trash review/gone",
      "trash art/blender/levels/level.blend1",
    ].sort(),
  );
});
