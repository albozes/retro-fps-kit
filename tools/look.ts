// Takes pictures of the game, without a window and without sound. It also prints each error of the page.
//
//   node tools/look.ts                              the view of the player at the start of the first level
//   node tools/look.ts --title                      the title screen
//   node tools/look.ts --level start --at 0,1.6,6,0,-5 --at 3,1.6,0,90,0
//                                                   one picture for each place: x,y,z in meters, then yaw and pitch in
//                                                   degrees. Yaw 0 looks north (-z), 90 looks west. 1.6 is eye height
//   more: --weapon <id>  --character <id>  --mode <id>  --phone (a phone held sideways)  --fire (the trigger is down)
//         --flag <name>=<value> (one more option of the address, for example of an own rule. It can come more than once)
//         --vr (in a headset that the tool plays: the picture shows both eyes, and no HUD)
//         --seconds <n> (wait this long first)  --out <folder> (default: review/look.
//         In the repo of the kit: a temporary folder, so no pictures lie beside the engine)
//
// In a project: npm run look -- --title
import { mkdirSync } from "node:fs";
import { createServer as createSocket } from "node:net";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { parseArgs } from "node:util";
import { chromium, devices } from "@playwright/test";
import { createServer } from "vite";
import { engineFolder, projectFolder } from "./build/gameFolder.ts";
import { enterFakeHeadset, fakeHeadset } from "./fakeHeadset.ts";
import { fakePointerLock } from "./fakePointerLock.ts";

const { values } = parseArgs({
  options: {
    title: { type: "boolean", default: false },
    level: { type: "string" },
    at: { type: "string", multiple: true, default: [] },
    weapon: { type: "string" },
    character: { type: "string" },
    mode: { type: "string" },
    phone: { type: "boolean", default: false },
    fire: { type: "boolean", default: false },
    vr: { type: "boolean", default: false },
    flag: { type: "string", multiple: true, default: [] },
    seconds: { type: "string", default: "0" },
    out: { type: "string", default: projectFolder === engineFolder ? join(tmpdir(), "retro-fps-kit-look") : join(projectFolder, "review/look") },
  },
});
const LOAD_MS = 90_000;

const freePort = await new Promise<number>((done) => {
  const socket = createSocket().listen(0, () => {
    const { port } = socket.address() as AddressInfo;
    socket.close(() => done(port));
  });
});
// Its own cache: `npm run dev` can run at the same time.
const cacheDir = join(projectFolder, "node_modules/.vite-look");
const server = await createServer({ configFile: join(engineFolder, "packages/client/vite.config.ts"), cacheDir, logLevel: "error", server: { port: freePort, open: false, hmr: false } });
await server.listen();
const browser = await chromium.launch().catch((error: Error) => {
  console.error(error.message.includes("Executable doesn't exist") ? "The picture tool needs its browser. Run once: npx playwright install chromium" : error.message);
  process.exit(1);
});
const problems = new Set<string>();
mkdirSync(values.out, { recursive: true });

/** False when the game did not start. The next pictures would fail in the same way. */
async function picture(name: string, at?: string): Promise<boolean> {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, ...(values.phone ? devices["iPhone 15 landscape"] : { viewport: { width: 1280, height: 720 } }) });
  await context.addInitScript(fakePointerLock);
  if (values.vr) await fakeHeadset(context);
  const page = await context.newPage();
  // A game that stops with a fault at the start does not come back: do not wait for it.
  let stop: (error: Error) => void = () => {};
  const fault = new Promise<never>((_, reject) => (stop = reject));
  fault.catch(() => {});
  let started = false;
  page.on("pageerror", (error) => {
    problems.add(error.message);
    if (!started) stop(error);
  });
  page.on("console", (message) => void (message.type() === "error" && problems.add(message.text())));
  const flags = new URLSearchParams({ debug: "" });
  if (!values.title) flags.set("front", "skip");
  for (const flag of ["level", "weapon", "character", "mode"] as const) if (values[flag]) flags.set(flag, values[flag]);
  for (const flag of values.flag) {
    const [key, value = ""] = flag.split("=");
    flags.set(key!, value);
  }
  if (values.vr) flags.set("vr", "");
  if (at) flags.set("camera", at);
  await page.goto(`${server.resolvedUrls!.local[0]}?${flags}`);
  try {
    const start = async () => {
      if (values.title) return page.locator("#title-screen").waitFor({ timeout: LOAD_MS });
      await page.locator("#play:enabled").click({ timeout: LOAD_MS });
      await page.waitForFunction(() => (window as unknown as { gameDebug(): { level?: { show: string } } }).gameDebug().level?.show === "shown", undefined, { timeout: LOAD_MS });
      await page.locator("#loading").waitFor({ state: "hidden", timeout: LOAD_MS });
    };
    await Promise.race([start(), fault]);
    started = true;
    if (values.vr) await enterFakeHeadset(page);
    if (values.fire && values.vr) await page.evaluate(() => window.headset!.controllers.right!.updateButtonValue("trigger", 1));
    else if (values.fire) await page.mouse.down();
    await page.waitForTimeout(500 + Number(values.seconds) * 1000);
  } catch (error) {
    problems.add(`The game did not start: ${(error as Error).message.split("\n")[0]}`);
  }
  const red = await page.locator("#load-error").textContent().catch(() => "");
  for (const line of (red ?? "").split("\n")) if (line) problems.add(line);
  const file = join(values.out, `${name}.png`);
  await page.screenshot({ path: file });
  await context.close();
  const short = relative(process.cwd(), file);
  console.log(short.startsWith("..") ? file : short);
  return started;
}

if (values.vr && (values.title || values.at.length > 0)) {
  console.error("--vr shows the view of the player. It does not work with --title or --at.");
  process.exit(1);
}
const name = `${values.title ? "title" : (values.level ?? "game")}${values.phone ? "-phone" : ""}${values.vr ? "-vr" : ""}`;
if (values.title || values.at.length === 0) await picture(name);
else for (const [index, at] of values.at.entries()) if (!(await picture(`${name}-${index + 1}`, at))) break;
await browser.close();
await server.close();
if (problems.size) {
  console.error(`\nThe page has errors:\n${[...problems].map((problem) => `  ${problem}`).join("\n")}`);
  process.exit(1);
}
process.exit(0);
