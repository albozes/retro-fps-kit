import { DEFAULT_CHARACTER, getCharacter, levelNpcs } from "@kit/sim";
import type { Level, LevelEnemy } from "@kit/sim";
import { Quaternion, Vector3 } from "three";
import { loadCharacterSkin, withCharacterSkin } from "./characterSkin.ts";
import { actorHeld, LevelEffects, LevelError } from "./levelEffects.ts";
import type { ActorPlace } from "./levelEffects.ts";
import { loadModel, trackLoad } from "./models.ts";

/** A person without an action stands with empty hands. The clip `idle` holds a weapon, so it is only the way out for a model without this clip. */
const CALM = "stand";
const UP = new Vector3(0, 1, 0);

type Actor = Pick<LevelEnemy, "name" | "character" | "action" | "position" | "yaw">;
const placeOf = ({ name, character, action, position, yaw }: Actor): ActorPlace => ({
  name,
  character,
  action: action!,
  position: new Vector3(...position),
  rotation: new Quaternion().setFromAxisAngle(UP, yaw),
});

/**
 * The level actors of a grey level (`enemies` with an `action` in the level file).
 * A level with finished parts has its actors in the part models, so this function gives nothing for it.
 * The exception is a level with `actors: "layout"`: its parts hold no actors.
 */
export function createLevelActors(level: Level, characterOf: (place: ActorPlace) => string, onError: (message: string) => void): LevelEffects | undefined {
  const layout = level.parts?.length && level.actors !== "layout" ? [] : (level.enemies ?? []);
  // The own people of the level come first in the list. A person with a pose is in people.ts. The model of the level or
  // the module shows the other people of a rule module.
  const people = levelNpcs(level, DEFAULT_CHARACTER).slice(0, level.npcs?.length ?? 0).filter(({ pose }) => pose === undefined).map((person) => ({ ...person, action: person.action ?? CALM }));
  const actors = layout
    .filter((enemy) => enemy.action !== undefined)
    .map((enemy) => ({ ...enemy, character: characterOf(placeOf(enemy)) }))
    .concat(people);
  if (actors.length === 0) return undefined;
  const effects = new LevelEffects();
  const load = async () => {
    const models = await Promise.all(
      actors.map(async ({ character, action }) => {
        const { model, skin } = getCharacter(character);
        const held = actorHeld(action!);
        const [body, map, tool] = await Promise.all([loadModel(model), skin === undefined ? undefined : loadCharacterSkin(skin), held ? loadModel(held) : undefined]);
        return { body: map ? withCharacterSkin(body, map) : body, tool };
      }),
    );
    actors.forEach((actor, index) => {
      const { body, tool } = models[index]!;
      const place = placeOf(actor);
      const calm = place.action !== CALM || body.animations.some(({ name }) => name === CALM);
      effects.addActor(calm ? place : { ...place, action: "idle" }, body, tool);
    });
    await effects.loading;
  };
  trackLoad(load()).catch((error: unknown) => {
    console.error(error);
    onError(error instanceof LevelError ? error.message : "The people of the level did not load. Reload the page.");
  });
  return effects;
}
