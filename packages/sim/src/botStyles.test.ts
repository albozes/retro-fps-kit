import { describe, expect, it } from "vitest";
import { botTuning } from "./bot.ts";
import { guardStyles, styleTuning } from "./botStyles.ts";
import { TICK_RATE } from "./fixedClock.ts";
import { getLevel } from "./level.ts";
import { createSimulation } from "./simulation.ts";
import { flatLevel, playerOf } from "./testHelpers.ts";

describe("fighting styles", () => {
  it("keeps the style that the level sets, and refuses an unknown one", () => {
    const level = getLevel("start");
    const guard = level.enemies!.find((enemy) => enemy.action === undefined)!;
    const change = (style: string) => ({ ...level, enemies: [{ ...guard, style }] });
    expect(guardStyles(change("nervous")).get(guard.name)).toBe("nervous");
    expect(() => guardStyles(change("brave"))).toThrow("unknown style");
  });

  it("changes the values of the difficulty, and the order of the difficulties stays", () => {
    const easy = styleTuning(botTuning("easy"), "marksman", 50);
    const hard = styleTuning(botTuning("hard"), "marksman", 60);
    expect(hard.aim.settledErrorDegrees).toBeLessThan(easy.aim.settledErrorDegrees);
    expect(hard.combat.shootersPerTarget).toBe(2);
    expect(easy.combat.retreatHealth).toBe(25);
    expect(styleTuning(botTuning(), "rusher", 60).combat.retreatHealth).toBe(0);
  });
});

describe("the styles in a fight", () => {
  /** A guard and a human who stands 14 m away for 12 s. Gives the distance and the walked way of the guard. */
  function fight(style: string) {
    const guard = { name: "SPAWN_ENEMY_1", position: [0, 0, -7] as const, yaw: Math.PI, character: "opponent", style };
    const level = { ...flatLevel, enemies: [guard] };
    const simulation = createSimulation(level);
    simulation.addPlayer(1);
    simulation.addBot(100, guard);
    const player = playerOf(simulation, 1);
    const bot = playerOf(simulation, 100);
    [player.x, player.y, player.z] = [0, 0, 7];
    let walked = 0;
    let nearest = Infinity;
    for (let tick = 0; tick < 12 * TICK_RATE; tick += 1) {
      player.health = 100;
      const from = [bot.x, bot.z] as const;
      simulation.step();
      walked += Math.hypot(bot.x - from[0], bot.z - from[1]);
      nearest = Math.min(nearest, Math.hypot(bot.x - player.x, bot.z - player.z));
    }
    return { walked, nearest };
  }

  it("the rusher comes close, the marksman stays away and moves least", () => {
    const [rusher, marksman, nervous] = [fight("rusher"), fight("marksman"), fight("nervous")];
    expect(rusher.nearest).toBeLessThan(8);
    expect(marksman.nearest).toBeGreaterThan(12);
    expect(nervous.nearest).toBeGreaterThan(rusher.nearest);
    expect(marksman.walked).toBeLessThan(Math.min(rusher.walked, nervous.walked));
  });
});
