// One team against the opponents of a level (`team` in modes.json, the goal `mission` in versus.json).
import { describe, expect, it } from "vitest";
import { TICK_SECONDS } from "./fixedClock.ts";
import { getMode } from "./modes.ts";
import { createSimulation } from "./simulation.ts";
import type { GameEvent, Simulation } from "./simulation.ts";
import { flatLevel, makeInput, playerOf } from "./testHelpers.ts";
import { checkSetup, createVersus, versusDefaults } from "./versus.ts";
import versusData from "@game/data/versus.json" with { type: "json" };

const team = getMode("coop").team!;
const setup = { ...versusDefaults, mode: "team" };
const points = versusData.missionPoints;
const distance = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

function steps(simulation: Simulation, seconds: number): GameEvent[] {
  const events: GameEvent[] = [];
  for (let tick = 0; tick < seconds / TICK_SECONDS; tick += 1) events.push(...simulation.step());
  return events;
}

function shoot(simulation: Simulation, id: number, yaw: number): GameEvent[] {
  simulation.queueInput(id, makeInput({ fire: true, yaw }));
  return simulation.step();
}

describe("a team", () => {
  it("does not hurt a teammate, and hurts a guard behind the teammate", () => {
    const simulation = createSimulation(flatLevel, { team });
    simulation.addPlayer(1);
    simulation.addPlayer(2);
    simulation.addBot(10_000, { name: "G", character: "opponent", position: [0, 0, -5], yaw: Math.PI });
    Object.assign(playerOf(simulation, 1), { x: 0, z: 5 });
    Object.assign(playerOf(simulation, 2), { x: 0, z: 1 });
    steps(simulation, 0.1);
    Object.assign(playerOf(simulation, 1), { x: 0, z: 5 });
    const hits = shoot(simulation, 1, 0).filter((event) => event.type === "hit");
    expect(hits).toMatchObject([{ attacker: 1, victim: 10_000 }]);
  });

  it("brings a player who was down back beside a living teammate, with a short protection", () => {
    const simulation = createSimulation(flatLevel, { team });
    simulation.addPlayer(1);
    simulation.addPlayer(2);
    const [mate, down] = [playerOf(simulation, 1), playerOf(simulation, 2)];
    Object.assign(mate, { x: 30, z: 30 });
    Object.assign(down, { alive: false, health: 0, respawnTicks: Math.round(team.respawnSeconds / TICK_SECONDS) });
    steps(simulation, team.respawnSeconds - 0.5);
    expect(down.alive).toBe(false);
    steps(simulation, 0.6);
    expect(down.alive).toBe(true);
    expect(distance(down, mate)).toBeLessThan(2);
  });
});

describe("Press Corps", () => {
  it("gives points for each guard and some more for the goal, and the goal ends the match", () => {
    const simulation = createSimulation(flatLevel, { team });
    const score = createVersus(setup, simulation);
    for (const id of [1, 2]) simulation.addPlayer(id, score.join(id, `P${id}`, "blaster"));
    const hit = (attacker: number, victim: number): GameEvent => ({ type: "hit", attacker, victim, zone: "body", damage: 60, killed: true, point: [0, 0, 0] });
    score.step([hit(1, 10_000), hit(2, 10_001), hit(10_002, 1)]);
    expect(score.state()).toMatchObject({ team: true, over: false });
    expect(score.state()).not.toHaveProperty("secondsLeft");
    score.step([{ type: "goal", player: 2 }]);
    expect(score.state()).toMatchObject({ over: true, winners: [2] });
    expect(score.state().scores).toMatchObject([
      { id: 2, score: points.guard + points.goal, knockouts: 1, goals: 1, downs: 0 },
      { id: 1, score: points.guard, knockouts: 1, goals: 0, downs: 1 },
    ]);
  });

  it("checks the difficulty of a setup", () => {
    expect(checkSetup({ ...setup, difficulty: "hard" })).toEqual({ ...setup, difficulty: "hard" });
    expect(checkSetup({ ...setup, difficulty: "toString" })).toBeUndefined();
  });
});
