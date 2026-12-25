/**
 * Takes headless screenshots of the flash lab (packages/client/fxlab.html). No pointer lock, no sound, no window.
 * Needs the dev server (`npm run dev`).
 *
 *   node tools/fx/flash_shots.ts [--out review/muzzle-flash] [--weapons a,b] [--styles comic,inked] [--views first,side,far] [--times 0.02] [--light dark]
 *
 * Writes one PNG for each combination: <out>/<style>_<weapon>_<view>_<light>_<ms>ms.png
 */
import { mkdirSync } from "node:fs";
import { parseArgs } from "node:util";
import { chromium } from "@playwright/test";
import { fakePointerLock } from "../fakePointerLock.ts";
import { projectFolder } from "../build/gameFolder.ts";
import { devOrigin } from "../tls.ts";
import ports from "../ports.json" with { type: "json" };
import weaponData from "@game/data/weapons.json" with { type: "json" };
import flashData from "@game/data/view/muzzleFlashes.json" with { type: "json" };

const { values } = parseArgs({
  options: {
    out: { type: "string", default: "review/muzzle-flash" },
    weapons: { type: "string" },
    styles: { type: "string", default: flashData.style },
    views: { type: "string", default: "first,side" },
    times: { type: "string", default: "0.02" },
    light: { type: "string", default: "dark" },
    port: { type: "string", default: String(ports.devClient) },
  },
});
const weapons = values.weapons?.split(",") ?? Object.entries(weaponData.weapons).filter(([, w]) => "model" in w).map(([id]) => id);
const list = (text: string) => text.split(",").filter(Boolean);
mkdirSync(values.out, { recursive: true });

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 960, height: 540 }, ignoreHTTPSErrors: true });
// The lab does not lock the pointer. The fake is there so that no change can take the mouse cursor (CLAUDE.md).
await context.addInitScript(fakePointerLock);
const page = await context.newPage();
page.on("pageerror", (error) => console.error("PAGE ERROR", error.message));
page.on("console", (message) => {
  if (message.type() === "error") console.error("CONSOLE", message.text());
});
try {
  for (const style of list(values.styles))
    for (const weapon of weapons)
      for (const view of list(values.views))
        for (const light of list(values.light))
          for (const time of list(values.times)) {
            const url = `${devOrigin(projectFolder, values.port)}/fxlab.html?ui=0&weapon=${weapon}&style=${style}&view=${view}&light=${light}&freeze=${time}`;
            await page.goto(url);
            await page.waitForFunction(() => document.title === "ready", undefined, { timeout: 30_000 });
            const file = `${values.out}/${style}_${weapon}_${view}_${light}_${Math.round(Number(time) * 1000)}ms.png`;
            await page.screenshot({ path: file });
            console.log(file);
          }
} finally {
  await browser.close();
}
