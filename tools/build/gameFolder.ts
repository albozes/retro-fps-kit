import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { Alias } from "vite";

/** The folder of the engine: `packages/`, `tools/`. */
export const engineFolder = resolve(import.meta.dirname, "../..");
/**
 * The folder of the game that the build puts on the engine. `GAME=starter` builds the starter room.
 * Each game folder has the same shape: `data/`, `client/`, `rules/` and `assets/`.
 * The engine is a folder of the project (`kit/`), or the engine repo is the project. So the game is in the engine
 * folder or beside it. `tools/project.py` has the same rule for the Python tools.
 */
// The kit repo has a package.json and no game: it shows the starter. The folder `kit/` of a project has none.
const name = process.env["GAME"] || (existsSync(resolve(engineFolder, "package.json")) && !existsSync(resolve(engineFolder, "game")) ? "starter" : "game");
const places = [engineFolder, dirname(engineFolder)].map((folder) => resolve(folder, name));
const found = places.find((place) => existsSync(resolve(place, "data/game.json")));
if (!found) throw new Error(`GAME=${name}: no data/game.json in ${places.join(" or ")}.`);
export const gameFolder = found;
/** The folder of the project: it holds the game, `art/`, `docs/`, `review/`, `certs/` and `node_modules/`. */
export const projectFolder = dirname(gameFolder);

/** The folder of the built game: `release/` of a project. In the engine repo it is `dist/` of the client. */
export const builtGame = projectFolder === engineFolder ? resolve(engineFolder, "packages/client/dist") : resolve(projectFolder, "release");

/** `installed/<package>/<file>`: a file of an installed package, for example its license text. */
export const installedAlias: Alias = { find: /^installed\//, replacement: `${projectFolder}/node_modules/` };

/** `@game/data/...` as in `game/package.json`, for a game folder. The workers and the style sheets use it too. */
export const aliasOf = (folder: string): Alias[] => [
  { find: /^@game\/data\/(assets|client|rules)\//, replacement: `${folder}/$1/` },
  { find: /^@game\/data\//, replacement: `${folder}/data/` },
  installedAlias,
];
export const gameAlias = aliasOf(gameFolder);
