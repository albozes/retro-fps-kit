import game from "@game/data/game.json" with { type: "json" };
import { DEFAULT_DIFFICULTY, cleanName, hasDifficulty } from "@kit/sim";
import flashData from "@game/data/view/muzzleFlashes.json" with { type: "json" };
import inputData from "./data/input.json" with { type: "json" };
import musicData from "@game/data/view/music.json" with { type: "json" };
import quality from "./data/quality.json" with { type: "json" };
import sfxData from "@game/data/view/sfx.json" with { type: "json" };
import { isAimAssistLevel } from "./input/aimAssist.ts";
import type { AimAssistLevel } from "./input/aimAssist.ts";
import type { Picture, QualityTier } from "./view/gameView.ts";

/** The browser keeps the data of each game under its own name (`storage` in game.json). */
const STORAGE_KEY = `${game.storage}.settings.v1`;
/**
 * The version of the saved settings. Version 2 (2026-12-20): the aim assist default changed from Auto to High.
 * A save without a version has Auto from the old default, so it gets the new default. Version 3 (2026-12-25): the
 * default is Auto again, or `aimAssist` of game.json. High pulled a mouse onto the heads.
 */
const SETTINGS_VERSION = 3;

export interface Settings extends Picture {
  mouse: number;
  controller: number;
  /** The controller rumbles at shots and hits. */
  rumble: boolean;
  /** Aim assist: "auto" follows the input type. A level applies to the mouse, the trackpad and the controller. */
  aimAssist: AimAssistLevel;
  /** The difficulty of the enemies (`difficulty` in game/data/bots.json). A change restarts a mission. */
  difficulty: string;
  /** The name that friends see in multiplayer. */
  name: string;
  /** Music volume, 0 to 1. */
  music: number;
  /** Volume of the sound effects, 0 to 1. */
  sound: number;
}

function validVolume(value: unknown, normal: number): number {
  return typeof value === "number" && value >= 0 && value <= 1 ? value : normal;
}

function validSensitivity(value: unknown): number {
  const { min, max, default: normal } = inputData.sensitivity;
  return typeof value === "number" && value >= min && value <= max ? value : normal;
}

/** The saved aim assist level. A level that was the default of an older version becomes the new default. */
function savedAimAssist(value: unknown, version: unknown): AimAssistLevel {
  const normal = ((game as { readonly aimAssist?: string }).aimAssist ?? inputData.aimAssist.default) as AimAssistLevel;
  if (!isAimAssistLevel(normal)) throw new Error(`game.json: aimAssist is "${String(normal)}". Use one of: ${Object.keys(inputData.aimAssist.levels).join(", ")}.`);
  if (!isAimAssistLevel(value)) return normal;
  const saved = typeof version === "number" ? version : 1;
  if ((value === "auto" && saved < 2) || (value === "high" && saved < 3)) return normal;
  return value;
}

/** The next lower picture quality, or `undefined` for the lowest. The tiers in `quality.json` go from low to high. */
export function lowerQuality(tier: QualityTier): QualityTier | undefined {
  const tiers = Object.keys(quality.tiers) as QualityTier[];
  return tiers[tiers.indexOf(tier) - 1];
}

/**
 * Reads the saved settings. A missing or bad value gets its default.
 * touch: a device with only a touch screen (a phone). It starts with a lower picture quality.
 */
export function loadSettings(touch = false): Settings {
  let saved: Partial<Record<keyof Settings | "version", unknown>> = {};
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") ?? {};
  } catch (error) {
    console.warn("The saved settings are not readable. The game uses the defaults.", error);
  }
  const tier = saved.quality;
  return {
    mouse: validSensitivity(saved.mouse),
    controller: validSensitivity(saved.controller),
    rumble: typeof saved.rumble === "boolean" ? saved.rumble : inputData.controller.rumbleDefault,
    aimAssist: savedAimAssist(saved.aimAssist, saved.version),
    difficulty: typeof saved.difficulty === "string" && hasDifficulty(saved.difficulty) ? saved.difficulty : DEFAULT_DIFFICULTY,
    name: cleanName(saved.name) ?? "",
    music: validVolume(saved.music, musicData.defaultVolume),
    sound: validVolume(saved.sound, sfxData.defaultVolume),
    retro: typeof saved.retro === "boolean" ? saved.retro : quality.retroDefault,
    flashes:
      typeof saved.flashes === "string" && flashData.choices.includes(saved.flashes) ? saved.flashes : flashData.style,
    quality:
      typeof tier === "string" && tier in quality.tiers ? (tier as QualityTier) : ((touch ? quality.touchDefault : quality.default) as QualityTier),
  };
}

export function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...settings, version: SETTINGS_VERSION }));
  } catch (error) {
    // A private window can refuse storage. The settings then stay until the page closes.
    console.warn("The browser did not save the settings.", error);
  }
}
