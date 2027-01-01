#!/usr/bin/env node
// Makes a new game project, or puts the newest kit into a project.
//   npx github:albozes/retro-fps-kit [folder]     the same without a copy of this repo
//   node tools/new/create.mjs [folder]            a new project: the kit in kit/, one grey room in game/
//   node tools/new/create.mjs --update [folder]   replaces kit/ only. The game does not change. A game without kit/ gets one.
//   ... --example=<name>                          a finished game from examples/ instead of the grey room
// Without a folder, it works in the folder where you are.
// Plain JavaScript: Node does not run TypeScript from node_modules, and `npx` starts this file from there.
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

const engine = resolve(import.meta.dirname, "../..");
const templates = join(import.meta.dirname, "project");
/** The parts of the engine folder that a project needs. */
const PARTS = ["packages", "tools", "starter", "skills", "tsconfig.base.json", "LICENSE", "THIRD_PARTY_LICENSES.md", "CHANGES.md"];
/** Tests of the engine and results of a build stay out. */
const LEAVE = /(^|\/)(node_modules|dist|__pycache__|\.DS_Store|\.wrangler)(\/|$)|\.test\.ts$/;
/** An agent or an editor can leave these in an empty folder. */
const QUIET = [".git", ".claude", ".vscode", ".idea", ".DS_Store"];
const LIST = "kit.json";

function fail(message) {
  console.error(message);
  process.exit(1);
}

const posix = (path) => path.split(sep).join("/");
const filesOf = (folder) => readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((file) => statSync(join(folder, file)).isFile()).map(posix);
/** Git on Windows gives text files other line ends. That is no edit, and each computer must write the same sums. */
function hash(file) {
  const bytes = readFileSync(file);
  const content = bytes.includes(0) ? bytes : Buffer.from(bytes.toString("latin1").replaceAll("\r\n", "\n"), "latin1");
  return createHash("sha256").update(content).digest("hex").slice(0, 16);
}

/** The files of kit/ that are not as the kit delivered them. */
function changedFiles(kit) {
  const list = join(kit, LIST);
  if (!existsSync(list)) return [LIST];
  const { files } = JSON.parse(readFileSync(list, "utf8"));
  return Object.entries(files).filter(([file, sum]) => !existsSync(join(kit, file)) || hash(join(kit, file)) !== sum).map(([file]) => file);
}

function copyKit(target) {
  for (const part of PARTS) cpSync(join(engine, part), join(target, part), { recursive: true, filter: (source) => !LEAVE.test(posix(relative(engine, source))) });
  const files = Object.fromEntries(filesOf(target).sort().map((file) => [file, hash(join(target, file))]));
  const { version } = JSON.parse(readFileSync(join(engine, "package.json"), "utf8"));
  writeFileSync(join(target, LIST), `${JSON.stringify({ _: "The kit delivered these files. Do not edit them: the update replaces this folder.", version, files }, null, 1)}\n`);
}

/** Claude Code finds skills in .claude/skills/. Each file there only points to the skill of the kit, so an update of the kit is enough. */
function pointToSkills() {
  for (const name of readdirSync(join(kit, "skills"))) {
    const skill = join(kit, "skills", name, "SKILL.md");
    if (!existsSync(skill)) continue;
    const head = /^---\n[\s\S]*?\n---\n/.exec(readFileSync(skill, "utf8").replaceAll("\r\n", "\n"))?.[0];
    if (!head) fail(`${skill} has no head with a name and a description.`);
    const target = join(project, ".claude/skills", name);
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, "SKILL.md"), `${head}\nRead \`kit/skills/${name}/SKILL.md\` and follow it. The kit makes this file. Do not edit it.\n`);
  }
}

const args = process.argv.slice(2);
const update = args.includes("--update");
const example = args.find((arg) => arg.startsWith("--example"))?.split("=")[1] ?? (args.includes("--example") ? "" : undefined);
const examples = readdirSync(join(engine, "examples"), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
if (example !== undefined && !examples.includes(example)) fail(`Give the name of an example: ${examples.map((name) => `--example=${name}`).join(", ")}`);
if (example !== undefined && update) fail("Use --update without --example.");
const folder = args.find((arg) => !arg.startsWith("--")) ?? ".";
const project = resolve(folder);
const kit = join(project, "kit");

if (update) {
  if (!existsSync(join(project, "game/data/game.json"))) fail(`${project} is not a project: it has no game/data/game.json.`);
  if (!existsSync(kit)) mkdirSync(kit);
  else if (!existsSync(join(kit, LIST))) fail(`${kit} is not the kit of a project.`);
  const changed = existsSync(join(kit, LIST)) ? changedFiles(kit) : [];
  if (changed.length) fail(`These files of kit/ were edited. Move the change to game/ first, then update again:\n  ${changed.join("\n  ")}`);
  const fresh = join(project, ".kit-new");
  const old = join(project, ".kit-old");
  rmSync(fresh, { recursive: true, force: true });
  copyKit(fresh);
  renameSync(kit, old);
  renameSync(fresh, kit);
  rmSync(old, { recursive: true, force: true });
  pointToSkills();
  console.log("The kit is new. Run: npm install && npm run check\nStop `npm run dev` and start it again: a running one still shows the old kit.");
} else {
  const there = existsSync(project) ? readdirSync(project).filter((name) => !QUIET.includes(name)) : [];
  if (there.length) fail(`The folder ${project} is not empty (${there.slice(0, 3).join(", ")}). Run this in an empty folder, or add the name of a new folder to the command, for example: my-game`);
  mkdirSync(project, { recursive: true });
  copyKit(kit);
  const source = example ? join(engine, "examples", example) : templates;
  if (!example) cpSync(join(engine, "starter"), join(project, "game"), { recursive: true });
  const name = basename(project).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "my-game";
  for (const file of filesOf(source)) {
    // npm leaves out a file with the name .gitignore, so the template has another name.
    const target = join(project, file === "gitignore" ? ".gitignore" : file);
    mkdirSync(dirname(target), { recursive: true });
    if (example) cpSync(join(source, file), target);
    else writeFileSync(target, readFileSync(join(source, file), "utf8").replaceAll("{{name}}", name));
  }
  pointToSkills();
  const versions = JSON.parse(readFileSync(join(engine, "package.json"), "utf8")).devDependencies;
  const own = join(project, "package.json");
  const settings = JSON.parse(readFileSync(own, "utf8"));
  settings.devDependencies = Object.fromEntries(Object.keys(settings.devDependencies).map((name) => [name, versions[name]]));
  writeFileSync(own, `${JSON.stringify(settings, null, 2)}\n`);
  // The browser keeps the settings under this name. An example has its own.
  const start = join(project, "game/data/game.json");
  writeFileSync(start, readFileSync(start, "utf8").replace('"storage": "my-game"', `"storage": "${settings.name}"`));
  console.log(`\nThe project is in ${project}.\n\n${project === process.cwd() ? "" : `  cd ${folder}\n`}  npm install\n  npm run dev\n`);
}
