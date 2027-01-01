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
//         --seen (the player as another player sees them: from the front, the side and the back. Two players on a real
//         game server, so it also shows what does not reach the other player. Furniture can stand in the way)
//         --built (the built game, not the development mode. Textures and models are packed there, so a fault can show
//         only in it. It takes about a minute longer)
//         --press <key>[:<milliseconds>] (the player presses a key first, for example --press KeyW:400 --press KeyE to walk
//         to a thing and use it. It can come more than once)
//         --seconds <n> (wait this long first)  --out <folder> (default: review/look.
//         In the repo of the kit: a temporary folder, so no pictures lie beside the engine)
//
// In a project: npm run look -- --title
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer as createWeb } from "node:http";
import { createServer as createSocket } from "node:net";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { parseArgs } from "node:util";
import { chromium, devices } from "@playwright/test";
import type { Page } from "@playwright/test";
import { build, createServer, preview } from "vite";
import { engineFolder, projectFolder } from "./build/gameFolder.ts";
import { enterFakeHeadset, fakeHeadset } from "./fakeHeadset.ts";
import { fakePointerLock } from "./fakePointerLock.ts";
import { tlsPaths } from "./tls.ts";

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
    seen: { type: "boolean", default: false },
    press: { type: "string", multiple: true, default: [] },
    built: { type: "boolean", default: false },
    flag: { type: "string", multiple: true, default: [] },
    seconds: { type: "string", default: "0" },
    out: { type: "string", default: projectFolder === engineFolder ? join(tmpdir(), "retro-fps-kit-look") : join(projectFolder, "review/look") },
  },
});
const LOAD_MS = 90_000;
/** `--seen`: the turn of the other player around the player in degrees (0 is the front), and the distance in meters. */
const SEEN = { front: 25, side: -80, back: 155 };
const SEEN_METERS = 2.3;

function stop(message: string): never {
  console.error(message);
  process.exit(1);
}
if (values.vr && (values.title || values.at.length > 0)) stop("--vr shows the view of the player. It does not work with --title or --at.");
if (values.seen && (values.title || values.vr || values.at.length > 0)) stop("--seen shows the player from outside. It does not work with --title, --at or --vr.");
if (values.press.length > 0 && (values.title || values.vr || values.at.length > 0)) stop("--press plays with the keyboard. It does not work with --title, --at or --vr.");
if (values.seen && !existsSync(tlsPaths(projectFolder).cert)) stop("--seen starts a game server, and that needs the local certificate. Run once: npm run cert");

const freePort = await new Promise<number>((done) => {
  const socket = createSocket().listen(0, () => {
    const { port } = socket.address() as AddressInfo;
    socket.close(() => done(port));
  });
});
// Its own cache: `npm run dev` can run at the same time.
const cacheDir = join(projectFolder, "node_modules/.vite-look");
const configFile = join(engineFolder, "packages/client/vite.config.ts");
/** `--seen`: the game server, on a free port of its own. */
const matches = createWeb();
let proxy = {};
if (values.seen) {
  const { attachGame } = await import("../packages/server/src/gameSocket.ts");
  attachGame(matches);
  await new Promise<void>((done) => matches.listen(0, "localhost", done));
  proxy = { proxy: { "/ws": { target: `ws://localhost:${(matches.address() as AddressInfo).port}`, ws: true } } };
}
/** `--built`: a folder of its own. The folder of `npm run build` stays as it is. */
const builtFolder = values.built ? mkdtempSync(join(tmpdir(), "retro-fps-kit-built-")) : undefined;
// With a game server, Vite also logs each page that closes as a lost connection.
const logLevel = values.seen ? "silent" : "error";
async function serve() {
  if (!builtFolder) {
    const server = await createServer({ configFile, cacheDir, logLevel, server: { port: freePort, open: false, hmr: false, ...proxy } });
    return server.listen();
  }
  const outDir = { build: { outDir: builtFolder } };
  await build({ configFile, logLevel, ...outDir });
  return preview({ configFile, logLevel, ...outDir, preview: { port: freePort, strictPort: true, open: false, ...proxy } });
}
const server = await serve();
// Two players in a heavy level are too slow without the graphics chip: the game server then closes the connection.
const browser = await chromium.launch(values.seen && process.platform === "darwin" ? { args: ["--use-angle=metal"] } : {}).catch((error: Error) => {
  console.error(error.message.includes("Executable doesn't exist") ? "The picture tool needs its browser. Run once: npx playwright install chromium" : error.message);
  process.exit(1);
});
const problems = new Set<string>();
mkdirSync(values.out, { recursive: true });

/** False when the game did not start. The next pictures would fail in the same way. */
async function picture(name: string, at?: string): Promise<boolean> {
  const { page, started } = await open(at);
  await save(page, name);
  await page.context().close();
  return started;
}

async function save(page: Page, name: string): Promise<void> {
  const file = join(values.out, `${name}.png`);
  await page.screenshot({ path: file });
  const short = relative(process.cwd(), file);
  console.log(short.startsWith("..") ? file : short);
}

/** The player, as a second player in the same match sees them. */
async function seen(name: string): Promise<void> {
  const own = await open(undefined, { width: 480, height: 270 });
  const other = own.started ? await open("0,0,0,0,0") : own;
  if (other.started) {
    for (const [side, turn] of Object.entries(SEEN)) {
      // The player can move or fall at the start, so each picture asks for the place again.
      const place = await own.page.evaluate(() => (window as unknown as { gameDebug(): { player?: { x: number; y: number; z: number; yaw: number } } }).gameDebug().player);
      if (!place) {
        problems.add("The player is not in the match.");
        break;
      }
      const yaw = place.yaw + (turn * Math.PI) / 180;
      const eye = [place.x - Math.sin(yaw) * SEEN_METERS, place.y + 1.35, place.z - Math.cos(yaw) * SEEN_METERS];
      const camera = [...eye, (yaw * 180) / Math.PI + 180, -8].map((value) => value.toFixed(3)).join();
      await other.page.evaluate((text) => (window as unknown as { gameReviewCamera(place: string, bare: boolean): void }).gameReviewCamera(text, true), camera);
      await other.page.waitForTimeout(400);
      await save(other.page, `${name}-${side}`);
    }
  }
  for (const { page } of new Set([own, other])) await page.context().close();
}

/** Opens the game and waits until the level shows. `at`: the place of a still camera. */
/** `at` is a still camera: nobody presses a key there. */
async function open(at?: string, size = { width: 1280, height: 720 }): Promise<{ readonly page: Page; readonly started: boolean }> {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, ...(values.phone ? devices["iPhone 15 landscape"] : { viewport: size }) });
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
  if (values.seen) flags.set("net", "server");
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
    for (const press of at ? [] : values.press) {
      const [key, milliseconds = "150"] = press.split(":");
      await page.keyboard.press(key!, { delay: Number(milliseconds) });
      await page.waitForTimeout(200);
    }
    await page.waitForTimeout(500 + Number(values.seconds) * 1000);
  } catch (error) {
    problems.add(`The game did not start: ${(error as Error).message.split("\n")[0]}`);
  }
  const red = await page.locator("#load-error").textContent().catch(() => "");
  for (const line of (red ?? "").split("\n")) if (line) problems.add(line);
  return { page, started };
}

const name = `${values.title ? "title" : (values.level ?? "game")}${values.phone ? "-phone" : ""}${values.vr ? "-vr" : ""}${values.built ? "-built" : ""}`;
if (values.seen) await seen(`${name}-seen`);
else if (values.title || values.at.length === 0) await picture(name);
else for (const [index, at] of values.at.entries()) if (!(await picture(`${name}-${index + 1}`, at))) break;
await browser.close();
await server.close();
if (builtFolder) rmSync(builtFolder, { recursive: true, force: true });
if (problems.size) {
  console.error(`\nThe page has errors:\n${[...problems].map((problem) => `  ${problem}`).join("\n")}`);
  process.exit(1);
}
process.exit(0);
