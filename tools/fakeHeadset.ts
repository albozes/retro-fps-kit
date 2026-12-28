// Plays a Quest 3 in a browser without a headset: `iwer`, the emulator of Meta. The page sees a real WebXR device.
// It cannot show the speed or the comfort of a real headset.
//
//   await fakeHeadset(context);      before the page loads
//   await enterFakeHeadset(page);    in the running level: presses "Play in VR"
//   page.evaluate(() => window.headset!.controllers.right!.updateButtonValue("trigger", 1));
import { fileURLToPath } from "node:url";
import type { BrowserContext, Page } from "@playwright/test";
import type { XRDevice } from "iwer";

declare global {
  interface Window {
    /** The emulated headset. Its place and its controllers can move. */
    headset?: XRDevice;
  }
}

export async function fakeHeadset(context: BrowserContext): Promise<void> {
  let emulator: string;
  try {
    emulator = import.meta.resolve("iwer");
  } catch {
    throw new Error("The headset test needs one package. Run once: npm install --save-dev --save-exact iwer@2.10.0");
  }
  await context.addInitScript({ path: fileURLToPath(new URL("../build/iwer.min.js", emulator)) });
  await context.addInitScript(() => {
    const { XRDevice, metaQuest3 } = (window as unknown as { IWER: typeof import("iwer") }).IWER;
    const device = new XRDevice(metaQuest3, { stereoEnabled: true });
    // Chromium has its own WebXR without a headset. The emulator takes its place.
    device.installRuntime({ forceInstall: true });
    device.position.set(0, 1.6, 0);
    device.controllers.right!.position.set(0.18, 1.35, -0.35);
    device.controllers.left!.position.set(-0.18, 1.35, -0.35);
    window.headset = device;
  });
}

export async function enterFakeHeadset(page: Page): Promise<void> {
  await page.evaluate(() => document.exitPointerLock());
  await page.locator("#enter-vr").click({ timeout: 10_000 });
  await page.waitForFunction(() => Boolean((window as unknown as { gameDebug(): { headset?: { muzzle: number[] } } }).gameDebug().headset), undefined, { timeout: 10_000 });
}
