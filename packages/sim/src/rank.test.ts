import { describe, expect, it } from "vitest";
import { botTuning } from "./bot.ts";
import { getCharacter } from "./catalog.ts";
import { rankHealth, rankTuning } from "./rank.ts";

describe("rank tuning", () => {
  const base = getCharacter("opponent");

  it("keeps the difficulty values for a character without scales", () => {
    const tuning = botTuning("normal");
    expect(rankTuning(tuning, base)).toBe(tuning);
    expect(rankHealth(tuning, base)).toBe(60);
    // A difficulty without bot health uses the character health.
    const { health: _own, ...plain } = tuning;
    expect(rankHealth(plain, base)).toBe(base.health);
  });

  it("scales the health and the aim errors, and keeps the other values", () => {
    const tuning = botTuning("normal");
    const strong = { ...base, botHealthScale: 1.4, botAimErrorScale: 0.5 };
    const scaled = rankTuning(tuning, strong);
    expect(rankHealth(tuning, strong)).toBe(84);
    expect(scaled.aim.startErrorDegrees).toBeCloseTo(tuning.aim.startErrorDegrees * 0.5);
    expect(scaled.aim.settledErrorDegrees).toBeCloseTo(tuning.aim.settledErrorDegrees * 0.5);
    expect(scaled.aim.moveErrorDegreesPerMeterPerSecond).toBeCloseTo(tuning.aim.moveErrorDegreesPerMeterPerSecond * 0.5);
    expect(scaled.aim.fireWithinDegrees).toBe(tuning.aim.fireWithinDegrees);
    expect(scaled.combat).toBe(tuning.combat);
  });
});
