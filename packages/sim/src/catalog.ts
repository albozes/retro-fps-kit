import game from "@game/data/game.json" with { type: "json" };
import characterData from "@game/data/characters.json" with { type: "json" };
import weaponData from "@game/data/weapons.json" with { type: "json" };
import type { Vec3 } from "./math.ts";

export type HitZone = "head" | "body" | "limb";

/** A hit zone is a capsule in character space. The character stands at the origin and looks along -Z. */
export interface HitZoneShape {
  readonly zone: HitZone;
  readonly from: Vec3;
  readonly to: Vec3;
  readonly radius: number;
}

export interface CharacterData {
  readonly displayName: string;
  /** The model file below `game/assets/models`, without `.glb`. */
  readonly model: string;
  readonly faction: string;
  readonly moveSpeed: number;
  readonly health: number;
  /** The weapon id that the character starts with. */
  readonly weapon: string;
  /** More weapons and tools at the start, when the player can carry them (`tools.ts`). */
  readonly tools?: readonly string[];
  /** The own weapon paint: a key of `skins` in the weapon data. A weapon without that key keeps its original look. Only the picture changes. */
  readonly weaponSkin?: string;
  /**
   * A texture for the model, below `art/textures` (a face and skin variant). It must use the UV layout of the model.
   * Without it the model shows its own texture.
   */
  readonly skin?: string;
  /**
   * A rank variant: on average 1 of `spawnEvery` guards of the base character spawns as this variant.
   * Without it, the variant is a plain skin variant.
   */
  readonly spawnEvery?: number;
  /** A harmless person of a level (a level actor). No guard ever spawns as this character. */
  readonly civilian?: boolean;
  /** A bot of this character has this times the bot health of the difficulty. Without it, 1. */
  readonly botHealthScale?: number;
  /** A bot of this character has this times the aim error of the difficulty. Below 1 aims better. Without it, 1. */
  readonly botAimErrorScale?: number;
  /** What happens to an enemy of this character after the last hit. Without it, it falls (clip `death`) and lies there. */
  readonly defeat?: Defeat;
  readonly hitZones: readonly HitZoneShape[];
}

export interface Defeat {
  /**
   * `faint`: it sits down with a turning head or falls flat, as in a comic. `stand`: it stops where it stands (for a
   * fade or an effect of the game). Each other word is a clip of view/rig.json. Without it, `death`.
   */
  readonly pose?: string;
  /** The body turns clear and leaves the match. Without it, the body stays. */
  readonly fade?: { readonly afterSeconds: number; readonly seconds: number };
}

/**
 * An entry of `characters.json`. An entry with `extends` copies all fields of that character
 * and changes only the fields it gives (for example `displayName` and `skin`).
 */
export type CharacterEntry = Partial<CharacterData> & { readonly extends?: string };

/**
 * A tool in the hand. A weapon is a tool with the effect "damage". Its parts: how to use it (press, or `hold`), its reach
 * (the line of the aim up to `range`, or the picture of a `flash`), its effect and its limit (`magazine`).
 */
export interface WeaponData {
  readonly displayName: string;
  /**
   * What the tool does to the objects of a level that accept this word (`objects.json`), for example "repair" or
   * "capture". Without it, "damage". A tool with another effect does not hurt people.
   */
  readonly effect?: string;
  /** The tool works as long as the fire button is down: its work counts in seconds. It has no shots and no magazine. */
  readonly hold?: true;
  /** The model file below `game/assets/models`, without `.glb`. A weapon without a model shows placeholder boxes. */
  readonly model?: string;
  /** "hitscan": a gun. "tool": works on objects. "hands": nothing in the hand. The first weapon or tool that the player takes replaces it. */
  readonly kind: string;
  readonly damage: number;
  /** The damage of a guard's shot at a player, before `damageScale` in bots.json. It has no falloff. Without it, `damage`. */
  readonly guardDamage?: number;
  /** The damage of a melee hit with this weapon. Without it, `damage`. */
  readonly meleeDamage?: number;
  readonly shotsPerSecond: number;
  readonly spreadDegrees: number;
  /**
   * Fast fire spreads more: each shot adds `degreesPerShot`, up to `maxDegrees`. The spread gets smaller again by
   * `coolDegreesPerSecond` while the weapon does not fire. Short bursts stay exact.
   */
  readonly bloom?: { readonly degreesPerShot: number; readonly maxDegrees: number; readonly coolDegreesPerSecond: number };
  /** Body and limb hits do less damage far away: full damage to `from` meters, then down to `share` at `to` meters. */
  readonly falloff?: { readonly from: number; readonly to: number; readonly share: number };
  readonly range: number;
  /** Only the Weapon Ladder gives this weapon. No player can pick it, and no crate holds it. */
  readonly ladderOnly?: true;
  /** The fire button starts a charge of this time. The shot comes at its end, also after a release of the button. */
  readonly chargeSeconds?: number;
  /** A shot that takes a player down throws the body back: meters per second along the shot and up. */
  readonly knockback?: { readonly speed: number; readonly up: number };
  /**
   * The shot is a slow rocket and not a ray. It bursts at the first wall or body, or at `range`. The burst hurts each
   * player in `burstMeters` with a free line to it: `damage` in the middle, `edgeShare` of it at the edge. Not the shooter.
   */
  readonly rocket?: { readonly metersPerSecond: number; readonly burstMeters: number; readonly edgeShare: number };
  /** The shot is a photo flash: it hits each player in the picture (this angle to each side of the aim) with a free line. */
  readonly flash?: { readonly halfAngleDegrees: number };
  readonly magazine: number;
  /**
   * The kind of ammo (`ammo.kinds` in pickups.json). A reload then takes the rounds from the reserve of the player, and
   * weapons with the same kind share it. Without it, the reloads are endless. Bots always have endless ammo.
   */
  readonly ammo?: string;
  /** The rounds for the reserve that come with the weapon, on top of a full magazine. */
  readonly reserve?: number;
  /** The rounds in the weapon that a beaten enemy drops: a number, or the least and the most, for example [1, 2]. Without it, a full magazine. */
  readonly dropRounds?: number | readonly number[];
  readonly reloadSeconds: number;
  /** The hands that hold the weapon: 2 for long guns. Without it, 1: revolvers and pistols are always one-handed. */
  readonly hands?: 1 | 2;
  /** Texture variants: skin id to the game texture below `art/textures`. The texture fits the UV layout of the model. */
  readonly skins?: Readonly<Record<string, string>>;
  /**
   * The shot pattern of a bot with this weapon. The first `wideShots` shots of each magazine miss by an angle in
   * `wideDegrees` (from, to). Each later shot has `exactShare` of the usual aim error of the bot.
   */
  readonly botAim?: { readonly wideShots: number; readonly wideDegrees: readonly number[]; readonly exactShare: number };
}

const entries = characterData as unknown as Record<string, CharacterEntry>;

function resolveCharacter(id: string, seen: readonly string[] = []): CharacterData {
  const entry = entries[id];
  if (!entry) throw new Error(`The character "${seen.at(-1)}" extends "${id}", which does not exist.`);
  if (seen.includes(id)) throw new Error(`The characters ${[...seen, id].join(" -> ")} extend each other in a loop.`);
  const { extends: base, ...own } = entry;
  return (base === undefined ? own : { ...resolveCharacter(base, [...seen, id]), ...own }) as CharacterData;
}

const characters: Record<string, CharacterData> = Object.fromEntries(
  Object.keys(entries).map((id) => [id, resolveCharacter(id)]),
);
const weapons = weaponData.weapons as Record<string, WeaponData>;

/** Tells if this "weapon" is the empty hands. */
export const isEmptyHands = (id: string): boolean => id !== "" && getWeapon(id).kind === "hands";

export function weaponIds(): string[] {
  return Object.keys(weapons);
}

export const DEFAULT_CHARACTER: string = game.defaultCharacter;

export function getCharacter(id: string): CharacterData {
  const character = characters[id];
  if (!character) throw new Error(`The character "${id}" does not exist.`);
  return character;
}

/** The ids of all characters, or of the characters of one faction, in the order of the data file. */
export function characterIds(faction?: CharacterData["faction"]): string[] {
  return Object.keys(characters).filter((id) => faction === undefined || characters[id]!.faction === faction);
}

/**
 * The character and its skin variants: the entries that extend it and change only the name, the skin and the weapon.
 * A bot picks one of them, so a group of guards does not look the same. A `civilian` is not one of them.
 */
export function skinVariants(id: string): string[] {
  getCharacter(id);
  const variants = Object.keys(entries).filter((other) => {
    const { extends: base, displayName: _name, skin: _skin, weapon: _weapon, ...rest } = entries[other]!;
    return base === id && Object.keys(rest).length === 0;
  });
  return [id, ...variants];
}

/** The rank variants of a character: the entries that extend it and give `spawnEvery`, rarest first. */
export function rankVariants(id: string): string[] {
  getCharacter(id);
  return Object.keys(entries)
    .filter((other) => entries[other]!.extends === id && entries[other]!.spawnEvery !== undefined)
    .sort((a, b) => getCharacter(b).spawnEvery! - getCharacter(a).spawnEvery!);
}

/**
 * The character of a guard of the base character `id`. `rankRoll` and `skinRoll` are numbers from 0 to 1.
 * A rank variant with `spawnEvery: 10` takes 1/10 of the rank rolls. The other guards get a random skin variant.
 */
export function guardCharacter(id: string, rankRoll: number, skinRoll: number): string {
  let share = 0;
  for (const rank of rankVariants(id)) {
    share += 1 / getCharacter(rank).spawnEvery!;
    if (rankRoll < share) return rank;
  }
  const variants = skinVariants(id);
  return variants[Math.floor(skinRoll * variants.length)]!;
}

/** Tells if a character with this id exists. */
export function hasCharacter(id: string): boolean {
  return Object.hasOwn(characters, id);
}

/** Tells if a weapon with this id exists. */
export function hasWeapon(id: string): boolean {
  return Object.hasOwn(weapons, id);
}

export function getWeapon(id: string): WeaponData {
  const weapon = weapons[id];
  if (!weapon) throw new Error(`The weapon "${id}" does not exist.`);
  return weapon;
}

/** The melee hit with the weapon in the hand (`melee` in weapons.json). */
export interface MeleeTuning {
  /** The largest distance from the feet of the attacker to the feet of the victim, seen from above. */
  readonly reachMeters: number;
  /** The largest height difference between the two feet. */
  readonly heightMeters: number;
  /** The full angle of the swing in front of the attacker. */
  readonly arcDegrees: number;
  /** The time from one swing to the next. */
  readonly cooldownSeconds: number;
  /** The weapon cannot fire this long after a swing. */
  readonly recoverSeconds: number;
  /** The swing lands this long after the press, when the weapon is at the target. Without it, at once. */
  readonly strikeSeconds?: number;
  /** A swing from behind at an enemy that has noticed nobody takes it down at once. behindDegrees: the full angle behind its back. Without it, a normal hit. */
  readonly takedown?: { readonly behindDegrees: number };
}

export const meleeTuning: MeleeTuning = weaponData.melee;

interface Facing {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
}

/** Tells if a swing of `attacker` reaches `victim`: near, on the same floor and in front. A wall between them is a question of the caller. */
export function inSwing(attacker: Facing, victim: Pick<Facing, "x" | "y" | "z">): boolean {
  const [dx, dz] = [victim.x - attacker.x, victim.z - attacker.z];
  const distance = Math.hypot(dx, dz);
  if (distance > meleeTuning.reachMeters || Math.abs(victim.y - attacker.y) > meleeTuning.heightMeters) return false;
  return distance < 1e-6 || (dx * -Math.sin(attacker.yaw) + dz * -Math.cos(attacker.yaw)) / distance >= Math.cos((meleeTuning.arcDegrees * Math.PI) / 360);
}

/** Tells if `attacker` stands behind the back of `victim` (`takedown`). The victim must also be unaware. */
export function isBehind(attacker: Pick<Facing, "x" | "z">, victim: Facing): boolean {
  if (!meleeTuning.takedown) return false;
  const [dx, dz] = [victim.x - attacker.x, victim.z - attacker.z];
  const distance = Math.hypot(dx, dz) || 1;
  return (dx * -Math.sin(victim.yaw) + dz * -Math.cos(victim.yaw)) / distance >= Math.cos((meleeTuning.takedown.behindDegrees * Math.PI) / 360);
}

const lethalZones: readonly string[] = weaponData.lethalZones;
const zoneMultipliers: Readonly<Partial<Record<HitZone, number>>> = weaponData.zoneMultipliers;

/** The share of the damage that a weapon keeps at a distance in meters. */
export function falloffShare(weapon: WeaponData, distance: number): number {
  if (!weapon.falloff) return 1;
  const { from, to, share } = weapon.falloff;
  const part = Math.min(1, Math.max(0, (distance - from) / (to - from)));
  return 1 + (share - 1) * part;
}

/**
 * Gives the damage of one hit. A hit in a lethal zone takes all the health that is left, at each distance.
 */
export function damageFor(weapon: WeaponData, zone: HitZone, healthLeft: number, distance = 0): number {
  if (lethalZones.includes(zone)) return healthLeft;
  const multiplier = zoneMultipliers[zone];
  if (multiplier === undefined) throw new Error(`The hit zone "${zone}" has no damage multiplier.`);
  return Math.min(healthLeft, weapon.damage * multiplier * falloffShare(weapon, distance));
}
