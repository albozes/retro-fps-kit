import { characterIds, getCharacter, getWeapon } from "../../packages/sim/src/index.ts";

/** One character for each model, with its own weapon, when that weapon has a model: the default list of the pose tools. */
export function armed(): { character: string; weapon: string }[] {
  const models = new Set<string>();
  return characterIds().flatMap((character) => {
    const { model, weapon } = getCharacter(character);
    if (models.has(model) || getWeapon(weapon).model === undefined) return [];
    models.add(model);
    return [{ character, weapon }];
  });
}
