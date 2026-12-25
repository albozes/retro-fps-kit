// Checks the data of the game: wrong words, missing fields, and names that nothing has. It lists all faults at once.
//
//   node tools/check.ts          (in a project: npm run check)
//
// 1. Each file in data/ must be good JSON.
// 2. The files with a type (weapons, characters, objects, modes, levels) are checked against the types of the engine.
// 3. Each name that points to another file must exist there (check/references.ts).
import { execFile } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { runnerImport } from "vite";
import { engineFolder, gameAlias, gameFolder, projectFolder } from "./build/gameFolder.ts";

const data = join(gameFolder, "data");
const show = (file: string): string => relative(process.cwd(), file) || file;
const faults: string[] = [];

/** The files with a type, and the type of the whole file. `{ [key]: unknown }` lets the other parts of a file pass. */
const TYPED: readonly (readonly [string, string])[] = [
  ["weapons.json", "{ readonly weapons: Readonly<Record<string, sim.WeaponData>>; readonly [key: string]: unknown }"],
  ["characters.json", "Readonly<Record<string, sim.CharacterEntry>>"],
  ["objects.json", "{ readonly kinds: Readonly<Record<string, sim.ObjectKind>> }"],
  ["modes.json", "{ readonly default: string; readonly modes: Readonly<Record<string, sim.ModeEntry>> }"],
];

const texts = new Map<string, string>();
for (const name of readdirSync(data, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".json"))) {
  const file = join(data, name);
  const text = readFileSync(file, "utf8");
  try {
    JSON.parse(text);
    texts.set(name, text);
  } catch (error) {
    faults.push(`${show(file)}: this is not good JSON. ${(error as Error).message}`);
  }
}

/** Takes the comments ("_...": "text") out and keeps each line and column. */
const withoutComments = (text: string): string => text.replace(/"_[^"]*"\s*:\s*"(?:[^"\\]|\\.)*"\s*,?/g, (comment) => comment.replace(/[^\n]/g, " "));

/** Puts each file into a TypeScript file with its type, so the compiler finds the wrong words. */
async function checkTypes(): Promise<void> {
  const folder = join(projectFolder, "node_modules/.cache/check-data");
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  const levels = [...texts.keys()].filter((name) => /^levels[\\/][^\\/]+\.json$/.test(name)).map((name) => [name, "sim.Level"] as const);
  const files = new Map<string, string>();
  for (const [name, type] of [...TYPED, ...levels]) {
    const text = texts.get(name);
    if (text === undefined) continue;
    const typed = `${name.replace(/[^a-z0-9]/gi, "_")}.ts`;
    files.set(typed, name);
    // The data starts on line 2, at the same column as in its own file.
    writeFileSync(join(folder, typed), `import type * as sim from "@kit/sim"; export const data: ${type} =\n${withoutComments(text)};\n`);
  }
  const paths = Object.fromEntries(["assets", "client", "rules"].map((part) => [`@game/data/${part}/*`, [`${gameFolder}/${part}/*`]]));
  const settings = {
    extends: join(engineFolder, "tsconfig.base.json"),
    compilerOptions: { lib: ["ES2024", "DOM", "DOM.Iterable"], module: "ESNext", moduleResolution: "Bundler", types: ["node", "vite/client"], paths: { ...paths, "@game/data/*": [`${gameFolder}/data/*`] } },
    // The rule modules add fields to the types of the engine.
    files: [...files.keys(), join(gameFolder, "rules/index.ts")],
  };
  writeFileSync(join(folder, "tsconfig.json"), JSON.stringify(settings));
  const compiler = join(projectFolder, "node_modules/typescript/lib/tsc.js");
  const output = await new Promise<string>((done) => execFile(process.execPath, [compiler, "-p", folder, "--pretty", "false"], { cwd: folder, maxBuffer: 1e8 }, (_error, out, problems) => done(out + problems)));
  // Other errors are faults of the code. `tsc -p .` shows them.
  for (const [, typed, line, column, message] of output.matchAll(/^(\w+\.ts)\((\d+),(\d+)\): error TS\d+: (.*)$/gm)) {
    const name = files.get(typed!);
    if (name) faults.push(`${show(join(data, name))}:${Number(line) - 1}:${column}: ${message!.replaceAll("import(\"@kit/sim\").", "")}`);
  }
}

if (faults.length === 0) {
  await checkTypes();
  const { module } = await runnerImport<{ faults: string[] }>(join(import.meta.dirname, "check/references.ts"), { root: engineFolder, configFile: false, logLevel: "error", resolve: { alias: gameAlias } });
  faults.push(...module.faults);
}
if (faults.length) {
  console.error(`The data of the game has ${faults.length === 1 ? "1 fault" : `${faults.length} faults`}:\n\n${faults.map((fault) => `  ${fault}`).join("\n")}\n`);
  process.exit(1);
}
console.log("The data of the game is good.");
