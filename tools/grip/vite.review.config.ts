// The client config with its own dependency cache, for review servers next to `npm run dev` (tools/grip/tp_shots.ts).
// Two dev servers with one cache folder could write the same files, so this one uses node_modules/.vite-review.
import { resolve } from "node:path";
import { defineConfig, mergeConfig } from "vite";
import { projectFolder } from "../build/gameFolder.ts";
import client from "../../packages/client/vite.config.ts";

export default defineConfig((env) =>
  mergeConfig(typeof client === "function" ? client(env) : client, {
    cacheDir: resolve(projectFolder, "node_modules/.vite-review"),
    server: { proxy: {} },
  }),
);
