import { characterIds, getCharacter, getWeapon } from "@kit/sim";
import weaponData from "@game/data/weapons.json" with { type: "json" };

/** What the player takes into a mission. */
export interface Loadout {
  readonly character: string;
  readonly weapon: string;
}

/** The weapons that the player can pick: each weapon with a model that is not only on the Weapon Ladder, in the order of the data file. */
export function weaponChoices(): string[] {
  return Object.keys(weaponData.weapons).filter((id) => getWeapon(id).model !== undefined && !getWeapon(id).ladderOnly);
}

/** The characters that the player can pick, in the order of the data file. */
export function characterChoices(): string[] {
  return characterIds();
}

/** The start loadout: the asked character (or the default) with the asked weapon (or the start weapon of the character). */
export function startLoadout(character: string, weapon: string | undefined): Loadout {
  return { character, weapon: weapon ?? getCharacter(character).weapon };
}
