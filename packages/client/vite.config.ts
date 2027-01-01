import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";
import ports from "../../tools/ports.json" with { type: "json" };
import { assetPlugin } from "../../tools/build/assetPlugin.ts";
import { dataNotes } from "../../tools/build/dataNotes.ts";
import { builtGame, gameAlias, gameFolder, projectFolder } from "../../tools/build/gameFolder.ts";
import { gamePage } from "../../tools/build/gamePage.ts";
import { devPort, serverPort } from "../../tools/gamePorts.ts";
import { loadTls, tlsPaths } from "../../tools/tls.ts";

const { version } = JSON.parse(readFileSync(resolve(projectFolder, "package.json"), "utf8")) as { version: string };
/** Without a certificate the page uses http. That is enough to play alone on this computer. */
const certificate = existsSync(tlsPaths(projectFolder).cert);

export default defineConfig(({ command }) => ({
  root: import.meta.dirname,
  // Relative addresses: the built game works in any folder of a web host.
  base: "./",
  // The icons, the share picture and the store files of the game.
  publicDir: resolve(gameFolder, "public"),
  resolve: { alias: gameAlias },
  // Vite looks for the libraries in this page before the start. A library that it finds later loads Three.js a second time, and the game stops.
  optimizeDeps: { entries: ["index.html"] },
  plugins: [dataNotes(), gamePage(), assetPlugin()],
  // The rules run in workers with the same data.
  worker: { plugins: () => [dataNotes()] },
  // The legal panel shows the version (ui/legal.ts).
  define: { "import.meta.env.VITE_APP_VERSION": JSON.stringify(version) },
  // Three.js alone is larger than the default warning limit of 500 kB. With three.quarks the game is about 890 kB.
  // `READABLE_BUILD=1` keeps the names of the functions, for a CPU profile of the built game.
  build: { outDir: builtGame, emptyOutDir: true, chunkSizeWarningLimit: 1000, ...(process.env["READABLE_BUILD"] === "1" ? { minify: false } : {}) },
  // `npm run starter`: the grey room of the kit on this Mac.
  preview: { host: "localhost", port: ports.starter },
  server: {
    host: "localhost",
    // Without `strictPort`: when the port is taken, Vite uses the next free one.
    port: devPort,
    // The game server on this Mac answers the game connection. It uses the same local certificate.
    proxy: {
      "/ws": { target: `wss://localhost:${serverPort}`, ws: true, secure: false },
      "/signal": { target: `wss://localhost:${serverPort}`, ws: true, secure: false },
    },
    // A build does not need the certificate.
    ...(command === "serve" && certificate ? { https: loadTls(projectFolder) } : {}),
  },
}));
