import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { gameFolder } from "./build/gameFolder.ts";
import ports from "./ports.json" with { type: "json" };

/**
 * Each game has its own ports, so several games can run at the same time on one computer. They come from its `storage`
 * name and stay the same: the browser keeps the settings and the best times for each address. When a port is
 * taken, the dev server and the game server use the next free one.
 */
const { storage } = JSON.parse(readFileSync(resolve(gameFolder, "data/game.json"), "utf8")) as { storage: string };
let hash = 7;
for (const letter of storage) hash = (hash * 31 + letter.codePointAt(0)!) % 1_000_003;
const own = hash % ports.games;

/** `npm run dev` */
export const devPort = ports.devFrom + own;
/** `npm run host` */
export const serverPort = ports.serverFrom + own;
