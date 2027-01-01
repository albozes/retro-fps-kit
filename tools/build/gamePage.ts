import { existsSync, readFileSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import type { Plugin } from "vite";
import { gameFolder as game } from "./gameFolder.ts";

const { title, carry, words } = JSON.parse(readFileSync(resolve(game, "data/game.json"), "utf8")) as { title: string; carry: number; words?: Readonly<Record<string, string>> };
/** Words of the menus that a game can change (`words` in game.json). The page names them as `{word: leave}`. */
const WORDS: Readonly<Record<string, string>> = { leave: "Leave mission", cast: "Character", awards: "Awards" };
for (const name of Object.keys(words ?? {})) {
  if (!(name in WORDS)) throw new Error(`game.json: "words" has "${name}". The menus know only these words: ${Object.keys(WORDS).join(", ")}.`);
}

/** The word of the game, or else the one of the engine. */
function wordOf(name: string): string {
  const word = words?.[name] ?? WORDS[name];
  if (word === undefined) throw new Error(`The page names the word "${name}". Add it to WORDS in tools/build/gamePage.ts.`);
  return word;
}
/** The keys for another tool: only in a game where the player carries more than one. */
const toolRow = carry > 1 ? `<tr><th scope="row">Change tool</th><td>1 to ${carry}, mouse wheel</td><td>D-pad left, right</td></tr>` : "";
const client = resolve(import.meta.dirname, "../../packages/client");
const plain = resolve(client, "parts");
/** The game folder as an address in index.html. The kit is the project, or the folder `kit/` of it. */
const fromPage = relative(client, game).split(sep).join("/");

// `PLAIN_SCREENS=1` builds the game with the plain screens of the engine: a check of these screens.
const onlyPlain = process.env["PLAIN_SCREENS"] === "1";
const PART = /<!-- part: ([\w-]+) -->/g;

/** `<!-- part: front -->` in index.html is a file of the game (`game/client/page/front.html`), or else the plain one of the engine. */
function partOf(name: string): string {
  const file = [...(onlyPlain ? [] : [resolve(game, "client/page", `${name}.html`)]), resolve(plain, `${name}.html`)].find(existsSync);
  if (!file) throw new Error(`The page part "${name}" does not exist. Make game/client/page/${name}.html.`);
  return readFileSync(file, "utf8").trim();
}

/** Puts the page parts of the game into index.html. `src="game:assets/ui/menu/logo.webp"` is a file of `game/`. */
export function gamePage(): Plugin {
  let serve = false;
  return {
    name: "game-page",
    configResolved: (config) => void (serve = config.command === "serve"),
    // Without the own screens and pictures of the game.
    enforce: "pre",
    load: (id) => (onlyPlain && id === resolve(game, "client/index.ts") ? "export const screens = {};" : undefined),
    transform: (code, id) => (onlyPlain && id.endsWith("/src/style.css") ? code.replace('@import "@game/data/theme.css";', "") : undefined),
    configureServer(server) {
      server.watcher.add(resolve(game, "client/page"));
      // A work page of the game, for example an editor: `game/client/pages/<name>.html`. The built game does not contain it.
      server.middlewares.use((request, response, next) => {
        const name = /^\/([\w-]+)\.html(\?|$)/.exec(request.url ?? "")?.[1];
        const file = name === undefined ? undefined : resolve(game, "client/pages", `${name}.html`);
        if (file === undefined || !existsSync(file)) return next();
        server.transformIndexHtml(request.url!, readFileSync(file, "utf8")).then((html) => {
          response.setHeader("content-type", "text/html");
          response.end(html);
        }, next);
      });
    },
    transformIndexHtml: {
      order: "pre",
      handler: (html) =>
        html
          // A part can hold a part of the engine, for example the cast picker.
          .replace(PART, (_, name: string) => partOf(name).replace(PART, (_, inner: string) => partOf(inner)))
          .replace("<!-- tools: change tool -->", toolRow)
          .replaceAll("{title}", title)
          .replace(/\{word: (\w+)\}/g, (_, name: string) => wordOf(name))
          .replace(/(src|href)="game:([^"]+)/g, (_, name: string, path: string) => {
            // The build leaves an address of a missing file as it is, and the page then shows a hole.
            if (!existsSync(resolve(game, path))) throw new Error(`A page part of the game names "game:${path}". This file does not exist.`);
            return `${name}="${serve ? `/@fs/${game.replaceAll("\\", "/").replace(/^\//, "")}` : fromPage}/${path}`;
          }),
    },
  };
}
