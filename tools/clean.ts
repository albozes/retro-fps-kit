// Removes old work files of agents and test runs. Run it with `npm run clean`.
// `npm run clean -- --dry-run` lists the files and changes nothing.
// Each browser test run calls cleanRepo() at the start.
//
// Rules:
// 1. test-results/dist-<pid>: client build of a test run (about 70 MB). Removed when the process <pid>
//    no longer runs. A killed run leaves it behind.
//    test-results/run-<pid>: results of a test run. Removed one day after the run, so an agent can
//    still read the failure files of the run before.
// 2. Other entries in test-results/ (probe output of agents): removed after KEEP_DAYS.
// 3. Entries in review/ (screenshots and renders): moved to the macOS Trash after KEEP_DAYS.
//    An entry is one folder, or one file or folder in review/tests/ and review/cinema/.
//    An entry stays when a text in docs/ or art/prompts/ names a file in it that exists. It is then a record.
//    marketing/ is never cleaned.
// 4. *.blend1 (Blender backup of the save before) in art/blender/: moved to the Trash after KEEP_DAYS.
//
// The age of a folder is the age of its newest file. They go to the Trash, so nothing is lost.
// Git cleans its own object store: each commit runs `git gc --auto`.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { projectFolder } from "./build/gameFolder.ts";

/** Days that agent work files stay. */
export const KEEP_DAYS = 7;

const repoRoot = projectFolder;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Folders in review/ that many jobs share. Each entry in them has its own age. */
const SHARED = ["tests", "cinema"];

interface Removal {
  path: string;
  bytes: number;
  how: "delete" | "trash";
  reason: string;
}

function walk(path: string, visit: (path: string, size: number, mtimeMs: number) => void): void {
  const stat = statSync(path, { throwIfNoEntry: false });
  if (!stat) return;
  if (stat.isDirectory()) {
    for (const name of readdirSync(path)) walk(join(path, name), visit);
  } else {
    visit(path, stat.size, stat.mtimeMs);
  }
}

/** Size in bytes and time of the newest file. An empty folder takes the time of the folder. */
function measure(path: string): { bytes: number; newestMs: number } {
  let bytes = 0;
  let newestMs = statSync(path).mtimeMs;
  let files = 0;
  walk(path, (_, size, mtimeMs) => {
    bytes += size;
    files += 1;
    if (files === 1 || mtimeMs > newestMs) newestMs = mtimeMs;
  });
  return { bytes, newestMs };
}

/** The files in review/ that the docs name with their full path and that exist. */
function namedFiles(root: string): string[] {
  const named = new Set<string>();
  for (const folder of ["docs", "art/prompts"]) {
    walk(join(root, folder), (path) => {
      if (!path.endsWith(".md")) return;
      for (const [name] of readFileSync(path, "utf8").matchAll(/review\/[\w./-]+\.\w+/g)) named.add(join(root, name));
    });
  }
  return [...named].filter((path) => existsSync(path));
}

/** Files directly in review/. Nothing belongs there: each file goes into the folder of its subject. */
export function looseReviewFiles(root = repoRoot): string[] {
  const review = join(root, "review");
  if (!existsSync(review)) return [];
  return readdirSync(review, { withFileTypes: true }).filter((entry) => entry.isFile() && entry.name !== ".DS_Store").map((entry) => entry.name);
}

function processRuns(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process runs, but belongs to another user.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

export function findRemovals(root = repoRoot, now = Date.now()): Removal[] {
  const limitMs = now - KEEP_DAYS * DAY_MS;
  const removals: Removal[] = [];

  const testResults = join(root, "test-results");
  if (existsSync(testResults)) {
    for (const name of readdirSync(testResults)) {
      if (name.startsWith(".")) continue;
      const path = join(testResults, name);
      const { bytes, newestMs } = measure(path);
      const run = /^(dist|run)-(\d+)$/.exec(name);
      if (run?.[1] === "dist") {
        if (!processRuns(Number(run[2]))) removals.push({ path, bytes, how: "delete", reason: "test run ended" });
      } else if (run) {
        if (!processRuns(Number(run[2])) && newestMs < now - DAY_MS) {
          removals.push({ path, bytes, how: "delete", reason: "test run ended a day ago" });
        }
      } else if (newestMs < limitMs) {
        removals.push({ path, bytes, how: "delete", reason: `older than ${KEEP_DAYS} days` });
      }
    }
  }

  const review = join(root, "review");
  if (existsSync(review)) {
    const named = namedFiles(root);
    const entries = readdirSync(review).flatMap((name) => (SHARED.includes(name) ? readdirSync(join(review, name)).map((child) => join(name, child)) : [name]));
    for (const name of entries) {
      if (name.endsWith(".DS_Store")) continue;
      const path = join(review, name);
      if (named.some((file) => file === path || file.startsWith(`${path}/`))) continue;
      const { bytes, newestMs } = measure(path);
      if (newestMs < limitMs) removals.push({ path, bytes, how: "trash", reason: `older than ${KEEP_DAYS} days` });
    }
  }

  walk(join(root, "art/blender"), (path, size, mtimeMs) => {
    if (path.endsWith(".blend1") && mtimeMs < limitMs) {
      removals.push({ path, bytes: size, how: "trash", reason: `Blender backup older than ${KEEP_DAYS} days` });
    }
  });

  return removals;
}

/** Removes the old files. Returns the freed bytes. Throws when a removal fails. */
export function cleanRepo({ dryRun = false, log = console.log } = {}): number {
  const removals = findRemovals();
  const verb = dryRun ? "would " : "";
  const deletes = removals.filter((removal) => removal.how === "delete");
  if (deletes.length > 0) {
    const mb = deletes.reduce((sum, removal) => sum + removal.bytes, 0) / 1e6;
    log(`clean: ${verb}delete ${deletes.length} old test output folders in test-results/ (${mb.toFixed(1)} MB)`);
  }
  const loose = looseReviewFiles();
  if (loose.length > 0) log(`clean: WARNING: ${loose.length} files lie directly in review/. Move each one into the folder of its subject: ${loose.slice(0, 5).join(", ")}`);
  let freed = 0;
  for (const removal of removals) {
    const mb = (removal.bytes / 1e6).toFixed(1);
    if (removal.how === "trash") log(`clean: ${verb}move ${relative(repoRoot, removal.path)} to the Trash (${mb} MB, ${removal.reason})`);
    if (dryRun) continue;
    if (removal.how === "delete") rmSync(removal.path, { recursive: true, force: true });
    else {
      try {
        execFileSync("/usr/bin/trash", [removal.path], { stdio: ["ignore", "ignore", "pipe"] });
      } catch (error) {
        // Another run can move the same file at the same time.
        if (existsSync(removal.path)) throw error;
        continue;
      }
    }
    freed += removal.bytes;
  }
  return freed;
}

if (import.meta.main) {
  const dryRun = process.argv.includes("--dry-run");
  const freed = cleanRepo({ dryRun });
  console.log(dryRun ? "Dry run: nothing changed." : `Freed ${(freed / 1e6).toFixed(1)} MB. Items in the Trash still use space until the Trash is emptied.`);
}
