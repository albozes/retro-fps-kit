import { describe, expect, it } from "vitest";
import botData from "@game/data/bots.json" with { type: "json" };
import { botTuning, canSee, difficultyIds, holdsRoom } from "./bot.ts";
import { getWeapon } from "./catalog.ts";
import { TICK_RATE } from "./fixedClock.ts";
import type { Level, LevelEnemy } from "./level.ts";
import { eyePosition } from "./player.ts";
import type { PlayerInput } from "./player.ts";
import { createSimulation, hitDamage } from "./simulation.ts";
import type { GameEvent, Simulation } from "./simulation.ts";
import { flatLevel, makeInput, playerOf } from "./testHelpers.ts";

const VILLAIN = "opponent";
const HUMAN = 1;
const BOT = 100;

/** The human spawns at z = 5 and looks to -z. */
function enemyAt(x: number, z: number, yaw: number, name = "SPAWN_ENEMY_1"): LevelEnemy {
  return { name, position: [x, 0, z], yaw, character: VILLAIN };
}

function run(simulation: Simulation, seconds: number, input: Partial<PlayerInput> = {}): GameEvent[] {
  const events: GameEvent[] = [];
  for (let i = 0; i < seconds * TICK_RATE; i += 1) {
    simulation.queueInput(HUMAN, makeInput(input));
    events.push(...simulation.step());
  }
  return events;
}

const shotsBy = (events: GameEvent[], id: number) => events.filter((event) => event.type === "shot" && event.player === id);
const hitsOn = (events: GameEvent[], id: number) => events.filter((event) => event.type === "hit" && event.victim === id);

function match(level: Level = flatLevel): Simulation {
  const simulation = createSimulation(level);
  simulation.addPlayer(HUMAN);
  return simulation;
}

describe("bots", () => {
  it("see a player in front, wait a moment, then shoot and hit", () => {
    let shots = 0;
    let hits = 0;
    // Ten bots, one after the other. The aim error comes from the bot id, so one bot alone can miss each shot.
    for (let id = BOT; id < BOT + 10; id += 1) {
      const simulation = match();
      // The bot stands 12 m in front of the human and looks at it (yaw 0 looks to -z, PI to +z).
      simulation.addBot(id, enemyAt(0, -7, Math.PI));
      const first = run(simulation, 0.3);
      expect(shotsBy(first, id)).toEqual([]);
      const events = run(simulation, 6);
      expect(simulation.botMode(id)).toBe("attack");
      expect(shotsBy(events, id).length).toBeGreaterThan(3);
      shots += shotsBy(events, id).length;
      hits += hitsOn(events, HUMAN).length;
    }
    // A fair fight: a still target at 12 m is hit, but not by each shot.
    expect(hits / shots).toBeGreaterThan(0.2);
    expect(hits / shots).toBeLessThan(0.6);
  });

  it("never kill a player with one head hit, and do less damage to players", () => {
    const gun = getWeapon("blaster");
    const { shots } = botTuning();
    // A bot head hit on a player counts as a body hit, with the bot damage scale.
    expect(hitDamage(gun, "head", 100, { botShot: true, botVictim: false, shots })).toEqual({
      zone: "body",
      damage: gun.damage * shots.damageScale,
    });
    // The last hit kills: no small health rest stays.
    expect(hitDamage(gun, "body", 3, { botShot: true, botVictim: false, shots }).damage).toBe(3);
    // A head hit of a player counts by the values of the game, on players and on bots.
    expect(hitDamage(gun, "head", 100, { botShot: false, botVictim: false, shots })).toEqual({ zone: "head", damage: gun.damage * 2 });
    expect(hitDamage(gun, "head", 60, { botShot: false, botVictim: true, shots }).damage).toBe(60);
    // A full-health player survives each single bot hit, on each difficulty.
    for (const id of difficultyIds()) {
      const tuning = botTuning(id).shots;
      expect(hitDamage(gun, "head", 100, { botShot: true, botVictim: false, shots: tuning }).damage).toBeLessThan(100);
    }

    // In play: the hits of a near bot are never head hits and never more than the scaled body damage.
    const simulation = match();
    simulation.addBot(BOT, enemyAt(0, 1, Math.PI));
    const hits = hitsOn(run(simulation, 20), HUMAN) as Extract<GameEvent, { type: "hit" }>[];
    expect(hits.length).toBeGreaterThan(2);
    expect(hits.every((hit) => hit.zone !== "head" && hit.damage <= gun.damage * shots.damageScale + 1e-9)).toBe(true);
  });

  it("do not see a player behind them or behind a wall, but hear a shot", () => {
    const simulation = match();
    simulation.addBot(BOT, enemyAt(0, -7, 0));
    expect(shotsBy(run(simulation, 3), BOT)).toEqual([]);
    expect(simulation.botMode(BOT)).toBe("guard");
    // The human fires into the air. The bot turns around and fights.
    run(simulation, 0.1, { fire: true, pitch: 1 });
    const events = run(simulation, 5);
    expect(shotsBy(events, BOT).length).toBeGreaterThan(0);

    const walled: Level = {
      ...flatLevel,
      boxes: [...flatLevel.boxes, { kind: "wall", min: [-3, 0, -2], max: [3, 3, -1] }],
    };
    const hidden = match(walled);
    hidden.addBot(BOT, enemyAt(0, -7, Math.PI));
    expect(shotsBy(run(hidden, 3), BOT)).toEqual([]);
    expect(hidden.botMode(BOT)).toBe("guard");
  });

  it("chase a player that hides, to the last place they saw it, when they do not hold their room", () => {
    const walled: Level = {
      ...flatLevel,
      // A wall in front of the human and to the right: the human steps behind it.
      boxes: [...flatLevel.boxes, { kind: "wall", min: [2, 0, 3], max: [12, 3, 3.5] }],
    };
    const { combat } = botTuning();
    const walk = (id: number) => {
      const simulation = match(walled);
      simulation.addBot(id, enemyAt(0, -13, Math.PI));
      run(simulation, 1.5);
      expect(simulation.botMode(id)).toBe("attack");
      // The human walks to x = 7, behind the wall.
      run(simulation, 1.2, { moveRight: 1 });
      // The bot first holds its gun on the place (`holdSeconds`), then it goes there.
      run(simulation, 4);
      expect(["chase", "search", "attack"]).toContain(simulation.botMode(id));
      const bot = playerOf(simulation, id);
      return Math.hypot(bot.x, bot.z + 13);
    };
    const ids = Array.from({ length: 20 }, (_, index) => BOT + index);
    expect(walk(ids.find((id) => !holdsRoom(id, combat))!)).toBeGreaterThan(4);
    // A guard that holds its room watches the place from there.
    expect(walk(ids.find((id) => holdsRoom(id, combat))!)).toBeLessThanOrEqual(combat.holdMeters + 1);
  });

  it("do not hurt each other, stay down after a death, and fall to a player", () => {
    const simulation = match();
    // Two bots in a line: the far one shoots through the near one at the human.
    simulation.addBot(BOT, enemyAt(0, -3, Math.PI));
    simulation.addBot(BOT + 1, enemyAt(0, -9, Math.PI, "SPAWN_ENEMY_2"));
    const events = run(simulation, 4);
    expect(hitsOn(events, BOT)).toEqual([]);
    expect(simulation.players().find((player) => player.id === BOT)!.health).toBe(botTuning().health);

    // The human aims at the head of the near bot in each tick and fires.
    for (let tick = 0; tick < 6 * TICK_RATE && playerOf(simulation, BOT).alive; tick += 1) {
      const human = playerOf(simulation, HUMAN);
      const near = playerOf(simulation, BOT);
      const distance = Math.hypot(near.x - human.x, near.z - human.z);
      const pitch = Math.atan2(near.y + 1.62 - (human.y + 1.62), distance);
      const yaw = Math.atan2(-(near.x - human.x), -(near.z - human.z));
      simulation.queueInput(HUMAN, makeInput({ fire: tick % 2 === 0, yaw, pitch }));
      simulation.step();
    }
    expect(playerOf(simulation, BOT).alive).toBe(false);
    run(simulation, 5);
    expect(playerOf(simulation, BOT).alive).toBe(false);
    expect(simulation.isBot(BOT)).toBe(true);
    expect(simulation.isBot(HUMAN)).toBe(false);
  });

  it("do not see a crouched player in tall plants, but see a standing head over them, and shots pass", () => {
    // Plants 1.35 m high in front of the human (z = 5). The bot stands at z = -5 and looks at the human.
    const plants: Level = { ...flatLevel, concealment: [{ name: "CONCEAL_1", min: [-1.5, 0, 3], max: [1.5, 1.35, 4.5] }] };
    const simulation = match(plants);
    // The human is down before the bot comes.
    run(simulation, 0.5, { crouch: true });
    simulation.addBot(BOT, enemyAt(0, -5, Math.PI));
    const hidden = run(simulation, 3, { crouch: true });
    expect(shotsBy(hidden, BOT)).toEqual([]);
    expect(simulation.botMode(BOT)).toBe("guard");

    // A shot from the plants hits the bot: plants do not stop shots.
    const human = playerOf(simulation, HUMAN);
    const bot = playerOf(simulation, BOT);
    const pitch = Math.atan2(bot.y + 1.15 - (human.y + 1.02), Math.hypot(bot.x - human.x, bot.z - human.z));
    simulation.queueInput(HUMAN, makeInput({ crouch: true, fire: true, pitch }));
    expect(hitsOn(simulation.step(), BOT).length).toBe(1);

    // Standing up shows the head over the plants.
    const plain = match(plants);
    plain.addBot(BOT, enemyAt(0, -5, Math.PI));
    expect(shotsBy(run(plain, 3), BOT).length).toBeGreaterThan(0);
  });

  it("take the values of a difficulty, and the normal values for each value it does not give", () => {
    expect(difficultyIds()).toEqual(["easy", "normal", "hard"]);
    expect(botTuning().health).toBe(botTuning("normal").health);
    // The blaster needs two body hits on easy and normal.
    for (const id of ["easy", "normal"]) expect(botTuning(id).health).toBeLessThanOrEqual(68);
    expect(botTuning("hard").combat.shootersPerTarget).toBe(2);
    expect(botTuning("hard").combat.preferMeters).toEqual(botTuning("normal").combat.preferMeters);
    expect(botTuning("easy").reaction.spotSeconds).toBeGreaterThan(botTuning("normal").reaction.spotSeconds);
    expect(botTuning("normal").reaction.spotSeconds).toBeGreaterThan(botTuning("hard").reaction.spotSeconds);
    expect(() => botTuning("nothing")).toThrow(/nothing/);
  });

  it("lie down without a body in another body", () => {
    const simulation = match();
    // Four bots close together, all with the same yaw: without the turn, their bodies lie in each other.
    const ids = [0, 1, 2, 3].map((i) => BOT + i);
    ids.forEach((id, i) => simulation.addBot(id, enemyAt(-0.9 + i * 0.6, -4, Math.PI, `SPAWN_ENEMY_${i + 1}`)));
    run(simulation, 0.2);
    // The human shoots each bot in the head.
    for (const id of ids) {
      for (let tick = 0; tick < 3 * TICK_RATE && playerOf(simulation, id).alive; tick += 1) {
        const human = playerOf(simulation, HUMAN);
        const bot = playerOf(simulation, id);
        const distance = Math.hypot(bot.x - human.x, bot.z - human.z);
        const pitch = Math.atan2(bot.y + 1.62 - (human.y + 1.62), distance);
        const yaw = Math.atan2(-(bot.x - human.x), -(bot.z - human.z));
        simulation.queueInput(HUMAN, makeInput({ fire: tick % 12 === 0, yaw, pitch }));
        simulation.step();
      }
      expect(playerOf(simulation, id).alive).toBe(false);
    }
    run(simulation, 1.5);
    // Each body as points along its lying line (bots.json bodies).
    const { fromMeters, toMeters, clearMeters } = botData.bodies;
    const line = (id: number) => {
      const { x, z, yaw } = playerOf(simulation, id);
      return Array.from({ length: 11 }, (_, i) => {
        const along = fromMeters + ((toMeters - fromMeters) * i) / 10;
        return [x + Math.sin(yaw) * along, z + Math.cos(yaw) * along] as const;
      });
    };
    let closest = Infinity;
    for (const a of ids) {
      for (const b of ids) {
        if (a >= b) continue;
        for (const [ax, az] of line(a)) for (const [bx, bz] of line(b)) closest = Math.min(closest, Math.hypot(ax - bx, az - bz));
      }
    }
    expect(closest).toBeGreaterThan(clearMeters - 0.15);
  });

  it("do not stand inside each other or inside a player", () => {
    const simulation = match();
    // Three bots at almost one place, one bot on the human. All chase the human after a shot.
    simulation.addBot(BOT, enemyAt(0, -6, Math.PI));
    simulation.addBot(BOT + 1, enemyAt(0.1, -6, Math.PI, "SPAWN_ENEMY_2"));
    simulation.addBot(BOT + 2, enemyAt(0, -6.1, Math.PI, "SPAWN_ENEMY_3"));
    simulation.addBot(BOT + 3, enemyAt(0, 5, 0, "SPAWN_ENEMY_4"));
    let closest = Infinity;
    for (let tick = 0; tick < 4 * TICK_RATE; tick += 1) {
      simulation.queueInput(HUMAN, makeInput({ fire: tick === 0 }));
      simulation.step();
      if (tick < TICK_RATE / 2) continue;
      const bodies = simulation.players().filter((player) => player.alive);
      for (const a of bodies) {
        for (const b of bodies) {
          if (a.id < b.id && Math.abs(a.y - b.y) < 1) closest = Math.min(closest, Math.hypot(a.x - b.x, a.z - b.z));
        }
      }
    }
    expect(closest).toBeGreaterThan(botData.spacing.bodyMeters - 0.05);
  });

  it("fight from a place: they do not run from side to side, and they stand when they shoot", () => {
    const simulation = match();
    simulation.addBot(BOT, enemyAt(0, -7, Math.PI));
    let reversals = 0;
    let shots = 0;
    let movingShots = 0;
    let headings: number[] = [];
    for (let tick = 0; tick < 30 * TICK_RATE; tick += 1) {
      playerOf(simulation, HUMAN).health = 100;
      simulation.queueInput(HUMAN, makeInput());
      const events = simulation.step();
      const bot = playerOf(simulation, BOT);
      const speed = Math.hypot(bot.vx, bot.vz);
      if (shotsBy(events, BOT).length > 0) {
        shots += 1;
        if (speed > 1) movingShots += 1;
      }
      // A reversal: a turn of the walk direction by more than 120 degrees within 0.6 s.
      headings.push(speed > 1 ? Math.atan2(bot.vx, bot.vz) : NaN);
      headings = headings.slice(-30);
      const now = headings.at(-1)!;
      if (headings.some((then) => Math.cos(now - then) < -0.5)) {
        reversals += 1;
        headings = [];
      }
    }
    expect(shots).toBeGreaterThan(8);
    expect(movingShots / shots).toBeLessThan(0.25);
    // The old bots had about 28 in this time.
    expect(reversals).toBeLessThanOrEqual(5);
  });

  it("keep the fight when the player is out of sight for a moment", () => {
    const walled: Level = { ...flatLevel, boxes: [...flatLevel.boxes, { kind: "wall", min: [1, 0, 3], max: [4, 3, 3.5] }] };
    const simulation = match(walled);
    simulation.addBot(BOT, enemyAt(0, -7, Math.PI));
    run(simulation, 1);
    expect(simulation.botMode(BOT)).toBe("attack");
    // The human goes behind the wall. The bot does not see it, but it stays in the fight.
    run(simulation, 0.3, { moveRight: 1 });
    const modes = new Set<string | undefined>();
    for (let i = 0; i < 0.8 * TICK_RATE; i += 1) {
      run(simulation, 1 / TICK_RATE);
      modes.add(simulation.botMode(BOT));
    }
    expect([...modes]).toEqual(["attack"]);
  });

  it("go behind a wall when they are badly hurt, and come back", () => {
    // A wall beside the bot. Behind it, the human does not see the bot.
    const walled: Level = { ...flatLevel, boxes: [...flatLevel.boxes, { kind: "wall", min: [1, 0, -6], max: [5, 3, -5.5] }] };
    const simulation = match(walled);
    simulation.addBot(BOT, enemyAt(0, -7, Math.PI));
    run(simulation, 1);
    playerOf(simulation, BOT).health = botTuning().combat.retreatHealth - 5;
    const sees = () => {
      const human = playerOf(simulation, HUMAN);
      const bot = playerOf(simulation, BOT);
      return canSee(walled, eyePosition(human), [bot.x, bot.y + 1.15, bot.z]);
    };
    run(simulation, 1.5);
    expect(sees()).toBe(false);
    const events = run(simulation, 12);
    expect(shotsBy(events, BOT).length).toBeGreaterThan(0);
  });

  it("send only two hunters after a player that hides", () => {
    const walled: Level = { ...flatLevel, boxes: [...flatLevel.boxes, { kind: "wall", min: [2, 0, 3], max: [14, 3, 3.5] }] };
    const simulation = match(walled);
    const ids = [0, 1, 2, 3, 4].map((i) => BOT + i);
    ids.forEach((id, i) => simulation.addBot(id, enemyAt(-6 + i * 2.5, -12, Math.PI, `SPAWN_ENEMY_${i + 1}`)));
    run(simulation, 1.5);
    run(simulation, 1.2, { moveRight: 1 });
    run(simulation, 2.5);
    const walking = ids.filter((id) => {
      const bot = playerOf(simulation, id);
      return simulation.botMode(id) !== "attack" && Math.hypot(bot.vx, bot.vz) > 1;
    });
    expect(ids.filter((id) => simulation.botMode(id) === "chase").length).toBeGreaterThan(2);
    expect(walking.length).toBeGreaterThan(0);
    expect(walking.length).toBeLessThanOrEqual(botTuning().combat.huntersPerTarget);
  });

  it("do not forget a shooter that hits them from far away", () => {
    const simulation = match();
    // 45 m: too far to see and too far to hear a shot.
    simulation.addBot(BOT, enemyAt(0, -40, 0));
    run(simulation, 20);
    const pitch = Math.atan2(1.15 - 1.62, 45);
    for (let i = 0; i < 40 && playerOf(simulation, BOT).health === botTuning().health; i += 1) run(simulation, 0.5, { fire: i % 2 === 0, pitch });
    expect(playerOf(simulation, BOT).health).toBeLessThan(botTuning().health!);
    run(simulation, 2);
    expect(simulation.botMode(BOT)).not.toBe("guard");
  });
});
