// Starts motionAudit.ts through Vite, because the game code uses `import.meta.glob`. Use: see motionAudit.ts.
import { runnerImport } from "vite";

await runnerImport(new URL("./motionAudit.ts", import.meta.url).pathname, { root: new URL("../../packages/client/", import.meta.url).pathname, configFile: false, logLevel: "error" });
