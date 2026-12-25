import { characterIds, getCharacter, getWeapon } from "@kit/sim";
import game from "@game/data/game.json" with { type: "json" };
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

/**
 * The characters that the player can pick (`chooseFrom` in game.json), in that order. Without the list there is no
 * choice: each player is the default character with its start weapon, and no screen shows the pickers.
 */
export function characterChoices(): readonly string[] {
  const list = (game as { readonly chooseFrom?: readonly string[] }).chooseFrom ?? [];
  const known = characterIds();
  for (const id of list) if (!known.includes(id)) throw new Error(`game.json: chooseFrom has the unknown character "${id}".`);
  return list;
}

/** The start loadout: the asked character (or the default) with the asked weapon (or the start weapon of the character). */
export function startLoadout(character: string, weapon: string | undefined): Loadout {
  return { character, weapon: weapon ?? getCharacter(character).weapon };
}
