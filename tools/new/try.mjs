#!/usr/bin/env node
// Makes a project in a temporary folder, installs, checks and builds it, updates it, and removes the folder.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const folder = mkdtempSync(join(tmpdir(), "kit-try-"));
const project = join(folder, "my-game");
const run = (cwd, command, ...args) => execFileSync(command, args, { cwd, stdio: "inherit" });
try {
  run(folder, "node", join(import.meta.dirname, "create.mjs"), project);
  run(project, "npm", "install", "--prefer-offline", "--no-audit", "--no-fund");
  run(project, "npm", "run", "check");
  run(folder, "node", join(import.meta.dirname, "create.mjs"), "--update", project);
  console.log("A new project works.");
} finally {
  rmSync(folder, { recursive: true, force: true });
}
