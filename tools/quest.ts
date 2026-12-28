// Opens the built game on a Quest that hangs on this computer with a USB cable. No Wi-Fi address and no certificate:
// the headset reaches the game as `localhost`, and a browser allows VR there.
//
//   node tools/quest.ts        in a project: node kit/tools/quest.ts
//   more: --level <id>  (starts there, without the title)
//
// It needs developer mode on the headset, and `adb` (Android platform tools). Ctrl+C ends it.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { build, preview } from "vite";
import { engineFolder } from "./build/gameFolder.ts";

const { values } = parseArgs({ options: { level: { type: "string" } } });

function stop(message: string): never {
  console.error(message);
  process.exit(1);
}

const sdk = join(homedir(), "Library/Android/sdk/platform-tools/adb");
const adb = existsSync(sdk) ? sdk : "adb";
function run(...args: string[]): string {
  try {
    return execFileSync(adb, args, { encoding: "utf8", timeout: 20_000 });
  } catch (error) {
    return stop((error as NodeJS.ErrnoException).code === "ENOENT" ? "adb is missing. Install it: brew install --cask android-platform-tools" : `adb ${args.join(" ")} failed: ${(error as Error).message}`);
  }
}

const devices = run("devices").split("\n").slice(1).map((line) => line.trim().split(/\s+/)).filter(([id]) => id);
if (devices.some(([, state]) => state === "unauthorized")) stop("The headset asks for permission. Put it on, choose \"Always allow from this computer\", then run this again.");
const ready = devices.filter(([, state]) => state === "device");
if (ready.length === 0) stop("No headset. Connect the Quest with a USB cable and wake it up. Developer mode must be on.");
if (ready.length > 1) stop(`More than one Android device: ${ready.map(([id]) => id).join(", ")}. Leave only the headset connected.`);

const configFile = join(engineFolder, "packages/client/vite.config.ts");
await build({ configFile, logLevel: "warn" });
const server = await preview({ configFile, logLevel: "error", preview: { host: "127.0.0.1", port: 5290, strictPort: true, open: false } });
const { port, protocol } = new URL(server.resolvedUrls!.local[0]!);
run("reverse", `tcp:${port}`, `tcp:${port}`);
const flags = new URLSearchParams({ vr: "", debug: "", ...(values.level === undefined ? {} : { level: values.level }) });
const address = `${protocol}//localhost:${port}/?${flags}`;
// The shell of the headset reads the line again, so the `&` needs quotes.
run("shell", `am start -a android.intent.action.VIEW -d '${address}'`);
console.log(`The game is open in the browser of the headset: ${address}\nStart a level, then press "Play in VR". Ctrl+C here ends it.`);
