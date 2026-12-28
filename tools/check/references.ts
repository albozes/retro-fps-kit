// The names in the data that point to another file. It reads the raw data first: a wrong name there stops the import of
// the engine, and then only one fault would show.
import { existsSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import characterData from "@game/data/characters.json" with { type: "json" };
import momentData from "@game/data/view/moments.json" with { type: "json" };
import game from "@game/data/game.json" with { type: "json" };
import { levelFiles } from "@game/data/levels.ts";
import modes from "@game/data/modes.json" with { type: "json" };
import objects from "@game/data/objects.json" with { type: "json" };
import pickups from "@game/data/pickups.json" with { type: "json" };
import versus from "@game/data/versus.json" with { type: "json" };
import adventures from "@game/data/view/adventures.json" with { type: "json" };
import briefings from "@game/data/view/briefings.json" with { type: "json" };
import levelEffects from "@game/data/view/levelEffects.json" with { type: "json" };
import objectLooks from "@game/data/view/objects.json" with { type: "json" };
import people from "@game/data/view/people.json" with { type: "json" };
import rig from "@game/data/view/rig.json" with { type: "json" };
import weaponItems from "@game/data/view/weaponItems.json" with { type: "json" };
import weaponData from "@game/data/weapons.json" with { type: "json" };
import { modules } from "@game/data/rules/index.ts";
import type { CharacterEntry, Level, WeaponData } from "@kit/sim";
import look from "@game/data/view/look.json" with { type: "json" };
import { varietyFaults } from "../../packages/client/src/view/varietyData.ts";
import { gameFolder } from "../build/gameFolder.ts";

/** Tells if a file of the game exists. The path starts in the folder of the game. */
const has = (path: string): boolean => existsSync(join(gameFolder, path));
/** The path as the reader sees it. */
const show = (path: string): string => relative(process.cwd(), join(gameFolder, path));

/** How many letters differ between two words. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    row = next;
  }
  return row[b.length]!;
}

async function check(): Promise<string[]> {
  const faults: string[] = [];
  const say = (file: string, text: string) => faults.push(`${show(file)}: ${text}`);
  /** `known`: the names that exist. `where`: the file that has them. */
  const need = (file: string, place: string, name: string | undefined, known: readonly string[], where: string): void => {
    if (name === undefined || known.includes(name)) return;
    const near = known.map((other) => [distance(name, other), other] as const).sort((a, b) => a[0] - b[0])[0];
    const hint = near && near[0] <= Math.max(2, name.length / 3) ? `Did you mean "${near[1]}"?` : `It has: ${known.slice(0, 12).join(", ")}${known.length > 12 ? ", ..." : ""}.`;
    say(file, `${place} is "${name}", but ${where} has no such name. ${hint}`);
  };
  const model = (file: string, place: string, name: string | undefined): void => {
    if (name !== undefined && !has(`assets/models/${name}.glb`)) say(file, `${place} is "${name}", but there is no file ${show(`assets/models/${name}.glb`)}. Export the model first.`);
  };

  const characters = characterData as unknown as Record<string, CharacterEntry>;
  const weapons = weaponData.weapons as unknown as Record<string, WeaponData>;
  const characterIds = Object.keys(characters);
  const weaponIds = Object.keys(weapons);
  const levelList = levelFiles as readonly Level[];
  const levelIds = levelList.map(({ id }) => id);
  const effects = ["operate", "auto", "damage", ...new Set(Object.values(weapons).flatMap(({ effect }) => effect ?? []))];

  need("data/game.json", "defaultCharacter", game.defaultCharacter, characterIds, "characters.json");
  (game as { chooseFrom?: readonly string[] }).chooseFrom?.forEach((id, i) => need("data/game.json", `chooseFrom[${i}]`, id, characterIds, "characters.json"));
  need("data/game.json", "defaultLevel", game.defaultLevel, levelIds, "the list in levels.ts");
  for (const [id, entry] of Object.entries(characters)) {
    need("data/characters.json", `${id}.extends`, entry.extends, characterIds, "characters.json");
    need("data/characters.json", `${id}.weapon`, entry.weapon, weaponIds, "weapons.json");
    entry.tools?.forEach((tool, i) => need("data/characters.json", `${id}.tools[${i}]`, tool, weaponIds, "weapons.json"));
    model("data/characters.json", `${id}.model`, entry.model);
    need("data/characters.json", `${id}.defeat.pose`, entry.defeat?.pose, ["faint", "stand", ...rig.clips.map(({ name }) => name)], "the list of the poses (faint, stand and each clip of view/rig.json)");
    if (entry.extends === undefined) for (const field of ["displayName", "model", "faction", "moveSpeed", "health", "weapon", "hitZones"] as const) if (entry[field] === undefined) say("data/characters.json", `${id} has no "${field}". Give it, or give "extends" with another character.`);
  }
  for (const [id, entry] of Object.entries(weapons)) model("data/weapons.json", `weapons.${id}.model`, entry.model);
  const ammo = (pickups as { ammo?: { kinds: Record<string, { max: number; box: number }> } }).ammo?.kinds ?? {};
  const ammoLooks = (weaponItems as { ammo?: Record<string, { model?: string }> }).ammo ?? {};
  for (const [id, entry] of Object.entries(weapons)) {
    need("data/weapons.json", `weapons.${id}.ammo`, entry.ammo, Object.keys(ammo), "ammo.kinds in pickups.json");
    if (entry.ammo === undefined && (entry.reserve !== undefined || entry.dropRounds !== undefined)) say("data/weapons.json", `weapons.${id} has "reserve" or "dropRounds", but no "ammo". Name its kind of ammo, or delete them.`);
  }
  for (const [id, { max, box }] of Object.entries(ammo)) {
    if (!(max > 0 && box > 0)) say("data/pickups.json", `ammo.kinds.${id} needs a "max" and a "box" above 0.`);
    if (!Object.hasOwn(ammoLooks, id)) say("data/view/weaponItems.json", `ammo has no entry "${id}". Give its name in the plural, and its model or colors.`);
    model("data/view/weaponItems.json", `ammo.${id}.model`, ammoLooks[id]?.model);
  }
  for (const level of levelList) for (const box of level.ammoBoxes ?? []) need(`data/levels/${level.id}.json`, `ammo of ${box.name}`, box.ammo, Object.keys(ammo), "ammo.kinds in pickups.json");
  for (const [id, kind] of Object.entries(objects.kinds as Record<string, { accepts: string }>)) {
    // A rule module can give an effect of its own.
    if (modules().length === 0) need("data/objects.json", `kinds.${id}.accepts`, kind.accepts, effects, "the list of the effects (operate, auto, damage and each `effect` in weapons.json)");
    if (!Object.hasOwn(objectLooks.kinds, id)) say("data/view/objects.json", `kinds has no entry "${id}". Give the prompt and the color of this object.`);
  }
  pickups.luckyCrate.weapons.forEach((weapon, i) => need("data/pickups.json", `luckyCrate.weapons[${i}]`, weapon, weaponIds, "weapons.json"));
  const restoreLooks = (weaponItems as { restores?: Record<string, { model?: string }> }).restores ?? {};
  const restoreIds = Object.keys((pickups as { restore?: { items: object } }).restore?.items ?? {});
  for (const id of restoreIds) {
    if (!Object.hasOwn(restoreLooks, id)) say("data/view/weaponItems.json", `restores has no entry "${id}". Give its message, and its model or colors.`);
    model("data/view/weaponItems.json", `restores.${id}.model`, restoreLooks[id]?.model);
  }
  const objectIds = levelList.flatMap(({ objects: all }) => (all ?? []).map(({ id }) => id));
  for (const [id, moment] of Object.entries(momentData.moments as Record<string, { on?: string; level?: string; shuts?: { object: string }; keys?: readonly { at: number; ease?: string }[] }>)) {
    const file = "data/view/moments.json";
    need(file, `moments.${id}.on`, moment.on, ["start", "won", ...objectIds.map((object) => `object:${object}`)], "the list of the starts (start, won and object:<id of an object in a level>)");
    need(file, `moments.${id}.level`, moment.level, levelIds, "the list in levels.ts");
    need(file, `moments.${id}.shuts.object`, moment.shuts?.object, objectIds, "the objects of the levels");
    const { keys = [] } = moment;
    if (keys.length === 0 || keys[0]!.at !== 0 || keys.some(({ at }, i) => i > 0 && !(at > keys[i - 1]!.at))) say(file, `moments.${id}.keys must start with "at": 0, and each next "at" must be larger.`);
    keys.forEach(({ ease }, i) => need(file, `moments.${id}.keys[${i}].ease`, ease, ["soft", "in", "even"], "the list of the eases"));
  }
  for (const level of levelList) for (const { name, item } of level.restores ?? []) need(`data/levels/${level.id}.json`, `item of ${name}`, item, restoreIds, "restore.items in pickups.json");
  for (const id of Object.keys(versus.levels)) need("data/versus.json", "a key of levels", id, levelIds, "the list in levels.ts");
  need("data/versus.json", "defaults.level", versus.defaults.level, Object.keys(versus.levels), "levels in versus.json");
  need("data/versus.json", "defaults.mode", versus.defaults.mode, Object.keys(versus.modes), "modes in versus.json");
  need("data/modes.json", "default", modes.default, Object.keys(modes.modes), "modes.json");
  for (const [id, mode] of Object.entries(modes.modes as Record<string, { extends?: string }>)) need("data/modes.json", `modes.${id}.extends`, mode.extends, Object.keys(modes.modes), "modes.json");
  for (const { id, mission } of adventures.adventures as readonly { id: string; mission?: { id: string; mode: string; level: string } }[]) {
    if (!mission) continue;
    need("data/view/adventures.json", `the level of "${id}"`, mission.level, levelIds, "the list in levels.ts");
    need("data/view/adventures.json", `the mode of "${id}"`, mission.mode, Object.keys(modes.modes), "modes.json");
    need("data/view/adventures.json", "an id", id, Object.keys(briefings.missions), "missions in view/briefings.json");
  }
  for (const file of readdirSync(join(gameFolder, "data/levels"))) if (file.endsWith(".json") && !levelIds.includes(file.replace(/\.json$/, ""))) say(`data/levels/${file}`, "no level in levels.ts has the name of this file. Add the file to the list, and give its id the same name.");

  // An action is a clip, or a scene of levelEffects.json with its own clips.
  const actions = [...[...rig.clips, ...rig.sceneClips].map(({ name }: { name: string }) => name), ...Object.keys(levelEffects.actors)];
  const poses = (people.poses as readonly { name: string }[]).map(({ name }) => name);
  for (const level of levelList) {
    const file = `data/levels/${level.id}.json`;
    for (const { name, action } of level.enemies ?? []) need(file, `action of ${name}`, action, actions, "view/rig.json");
    for (const { name, character, action, pose } of level.npcs ?? []) {
      need(file, `character of ${name}`, character, characterIds, "characters.json");
      need(file, `action of ${name}`, action, actions, "view/rig.json");
      need(file, `pose of ${name}`, pose, poses, "view/people.json");
    }
  }
  for (const fault of varietyFaults(undefined, characterIds)) say("data/view/look.json", fault);
  for (const field of ["calmHand", "aimHand"] as const) {
    const hands = (look as { thirdPerson?: Partial<Record<typeof field, object>> }).thirdPerson?.[field] ?? {};
    for (const id of Object.keys(hands)) need("data/view/look.json", `thirdPerson.${field}`, id, characterIds, "characters.json");
  }
  if (faults.length) return faults;
  // The engine has the last checks: the form of each level, its goals, its objects and the rules of the own modules.
  try {
    const sim = await import("@kit/sim");
    for (const level of levelList) {
      try {
        sim.checkLevel(level);
      } catch (error) {
        faults.push((error as Error).message);
      }
    }
  } catch (error) {
    faults.push((error as Error).message);
  }
  return faults;
}

export const faults = await check();
