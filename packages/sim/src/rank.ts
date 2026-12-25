import type { BotTuning } from "./bot.ts";
import type { CharacterData } from "./catalog.ts";

/**
 * The bot values of a guard of a stronger rank (for example a leader).
 * `botHealthScale` and `botAimErrorScale` of the character change the values of the difficulty.
 */
export function rankTuning(tuning: BotTuning, character: CharacterData): BotTuning {
  const scale = character.botAimErrorScale ?? 1;
  if (scale === 1) return tuning;
  const { aim } = tuning;
  return {
    ...tuning,
    aim: {
      ...aim,
      startErrorDegrees: aim.startErrorDegrees * scale,
      settledErrorDegrees: aim.settledErrorDegrees * scale,
      moveErrorDegreesPerMeterPerSecond: aim.moveErrorDegreesPerMeterPerSecond * scale,
    },
  };
}

/** The start health of a bot: the bot health of the difficulty (or the character health) times `botHealthScale`. */
export function rankHealth(tuning: BotTuning, character: CharacterData): number {
  return Math.round((tuning.health ?? character.health) * (character.botHealthScale ?? 1));
}
