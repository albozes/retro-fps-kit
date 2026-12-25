/**
 * Review shots of the third-person hold options (tools/grip/tpOptions.ts) in the flash lab, headless. It starts its own
 * Vite server on a free port (not `npm run dev`) and stops it at the end. No window, no sound, no pointer lock.
 *
 *   node tools/grip/tp_shots.ts <weapon> [--options hip,chest] [--current] [--close] [--character <id>]
 *
 * `--current` also shoots the hold without hold data (the clip pose). `--close` shoots the close views of the hands
 * (TP_CLOSE_VIEWS) in place of the whole body. Writes
 * review/grip-options/<weapon>-tp-<option>-<view>.png, then `python3 tools/grip/sheet.py <weapon> --tp` makes the sheets.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { chromium } from "@playwright/test";
import { fakePointerLock } from "../fakePointerLock.ts";
import { projectFolder } from "../build/gameFolder.ts";
import { devOrigin } from "../tls.ts";

const REPO = new URL("../../", import.meta.url).pathname;
const [weapon, ...flags] = process.argv.slice(2);
if (!weapon) throw new Error("Usage: node tools/grip/tp_shots.ts <weapon> [--options a,b] [--current] [--close]");
const option = (name: string) => (flags.includes(name) ? flags[flags.indexOf(name) + 1] : undefined);
const file = `${projectFolder}/review/grip/out/${weapon}-tp-options.json`;
const current = flags.includes("--current");
/** `--character <id>`: shoot this character, not the player. */
const character = option("--character");
if (!existsSync(file) && !current) throw new Error(`Run node tools/grip/tpOptions.ts ${weapon} first: ${file} is missing.`);
const wanted = option("--options")?.split(",");
const all = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { name: string; hold: unknown }[]) : [];
const options = all.filter((item) => !wanted || wanted.includes(item.name));
const shots: { name: string; hold?: unknown }[] = [...(current ? [{ name: "current" }] : []), ...options];

/** Camera views: orbit yaw, pitch (degrees), distance (meters), and the aim pitch of the character. */
export const TP_VIEWS: Record<string, { orbit: string; aim: number }> = {
  front: { orbit: "20,8,2.2", aim: 0 },
  right: { orbit: "90,5,2.2", aim: 0 },
  left: { orbit: "-90,5,2.2", aim: 0 },
  back: { orbit: "160,20,2.2", aim: 0 },
  "aim-up": { orbit: "80,5,2.4", aim: 0.5 },
  "aim-down": { orbit: "80,5,2.4", aim: -0.5 },
};

/** Close views of the right hand, at level aim: to check grips and cuts, which the whole-body views are too small for. */
export const TP_CLOSE_VIEWS: Record<string, { orbit: string; aim: number }> = {
  "close-front": { orbit: "15,5,0.5", aim: 0 },
  "close-right": { orbit: "90,0,0.5", aim: 0 },
  "close-left": { orbit: "-90,0,0.5", aim: 0 },
  "close-top": { orbit: "40,55,0.5", aim: 0 },
  "close-under": { orbit: "60,-30,0.5", aim: 0 },
  "close-back": { orbit: "150,25,0.5", aim: 0 },
};
const views = flags.includes("--close") ? TP_CLOSE_VIEWS : TP_VIEWS;

const port = await new Promise<number>((resolve, reject) => {
  const probe = createServer();
  probe.once("error", reject);
  probe.listen(0, "localhost", () => {
    const address = probe.address();
    probe.close(() => resolve(typeof address === "object" && address ? address.port : 0));
  });
});
// Own config: own dependency cache, so the lock of Vite (one dev server per project) can be bypassed safely.
const vite = spawn("npx", ["vite", "--config", `${REPO}tools/grip/vite.review.config.ts`, "--port", String(port), "--strictPort", "--bypass-lock"], {
  cwd: `${REPO}packages/client`,
  stdio: ["ignore", "pipe", "pipe"],
});
let viteLog = "";
vite.stdout.on("data", (chunk) => (viteLog += String(chunk)));
vite.stderr.on("data", (chunk) => (viteLog += String(chunk)));
const browser = await chromium.launch({ headless: true });
try {
  // Fail at once when the server stops or does not answer.
  const started = Date.now();
  for (;;) {
    if (vite.exitCode !== null) throw new Error(`Vite stopped:\n${viteLog}`);
    if (Date.now() - started > 30_000) throw new Error(`Vite did not start in 30 s:\n${viteLog}`);
    if (viteLog.includes("Local:")) break;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  const context = await browser.newContext({ viewport: { width: 960, height: 540 }, ignoreHTTPSErrors: true });
  await context.addInitScript(fakePointerLock);
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  mkdirSync(`${projectFolder}/review/grip-options`, { recursive: true });
  for (const shot of shots) {
    const hold = shot.hold ? `&tpHold=${Buffer.from(JSON.stringify(shot.hold)).toString("base64url")}` : "";
    for (const [view, { orbit, aim }] of Object.entries(views)) {
      const url = `${devOrigin(projectFolder, port)}/fxlab.html?ui=0&still&light=day&view=far&weapon=${weapon}&orbit=${orbit}&aim=${aim}&freeze=0.5${views === TP_CLOSE_VIEWS ? "&focus=hand" : ""}${character ? `&character=${character}` : ""}${hold}`;
      const out = `${projectFolder}/review/grip-options/${weapon}-tp-${character ? `${character}-` : ""}${shot.name}-${view}.png`;
      // A busy Mac can stall one page load: try each view up to 3 times, then fail with the error.
      for (let attempt = 1; ; attempt++) {
        try {
          await page.goto(url, { timeout: 120_000 });
          await page.waitForFunction(() => document.title === "ready", undefined, { timeout: 120_000 });
          await page.screenshot({ path: out, timeout: 60_000 });
          break;
        } catch (error) {
          if (attempt >= 3) throw error;
          console.log(`retry ${view} (${(error as Error).message.split("\n")[0]})`);
        }
      }
      console.log(out);
    }
  }
  if (problems.length) throw new Error(`Page errors:\n${problems.join("\n")}`);
} finally {
  await browser.close();
  vite.kill();
}
