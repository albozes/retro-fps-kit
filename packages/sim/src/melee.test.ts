import { describe, expect, it } from "vitest";
import { getWeapon, meleeTuning } from "./catalog.ts";
import { TICK_RATE, TICK_SECONDS } from "./fixedClock.ts";
import type { Level } from "./level.ts";
import type { PlayerInput } from "./player.ts";
import { parseClientMessage } from "./protocol.ts";
import { createSimulation } from "./simulation.ts";
import type { GameEvent, Simulation } from "./simulation.ts";
import { flatLevel, makeInput, playerOf } from "./testHelpers.ts";

const ATTACKER = 1;
const VICTIM = 2;
/** Until a swing has landed. */
const STRIKE = (meleeTuning.strikeSeconds ?? 0) + TICK_SECONDS * 2;

/** The attacker at (0, 0, 5) looks to -z. The victim stands `distance` in front of it. */
function duel(distance: number, level: Level = flatLevel, weapon = "blaster") {
  const simulation = createSimulation(level);
  simulation.addPlayer(ATTACKER, weapon, undefined, { at: { position: [0, 0, 5], yaw: 0 } });
  simulation.addPlayer(VICTIM, undefined, undefined, { at: { position: [0, 0, 5 - distance], yaw: Math.PI } });
  run(simulation, 0.1);
  return simulation;
}

function run(simulation: Simulation, seconds: number, input: Partial<PlayerInput> = {}): GameEvent[] {
  const events: GameEvent[] = [];
  for (let i = 0; i < Math.max(1, Math.round(seconds * TICK_RATE)); i += 1) {
    simulation.queueInput(ATTACKER, makeInput(input));
    simulation.queueInput(VICTIM, makeInput({ yaw: Math.PI }));
    events.push(...simulation.step());
  }
  return events;
}

const hits = (events: GameEvent[]) => events.filter((event) => event.type === "hit");
const swings = (events: GameEvent[]) => events.filter((event) => event.type === "melee");

describe("melee", () => {
  it("hits an enemy in reach with the damage and reaction of a body hit of the weapon in the hand", () => {
    const simulation = duel(1.2);
    const ammo = playerOf(simulation, ATTACKER).ammo;
    const events = run(simulation, STRIKE, { melee: true });
    expect(swings(events)).toEqual([{ type: "melee", player: ATTACKER, hit: true }]);
    expect(hits(events)).toEqual([
      expect.objectContaining({ attacker: ATTACKER, victim: VICTIM, zone: "body", damage: getWeapon("blaster").damage, melee: true }),
    ]);
    // No ammo, no shot: the guards hear nothing.
    expect(playerOf(simulation, ATTACKER).ammo).toBe(ammo);
    expect(events.some((event) => event.type === "shot")).toBe(false);
  });

  it("uses the own melee damage of the tool in the hand", () => {
    const events = run(duel(1.2, flatLevel, "wrench"), STRIKE, { melee: true });
    expect(hits(events)[0]).toMatchObject({ damage: getWeapon("wrench").meleeDamage! });
  });

  it("strikes with the trigger when a tool is in the hand, once for each press", () => {
    const simulation = duel(1.2, flatLevel, "wrench");
    expect(hits(run(simulation, STRIKE, { fire: true }))[0]).toMatchObject({ melee: true });
    expect(swings(run(simulation, meleeTuning.cooldownSeconds * 2, { fire: true }))).toHaveLength(0);
    // The picture hangs for 2 seconds, and no input comes. The trigger is still down.
    for (let i = 0; i < TICK_RATE * 2; i += 1) simulation.step();
    expect(swings(run(simulation, STRIKE, { fire: true }))).toHaveLength(0);
    expect(swings(run(duel(1.2), STRIKE, { fire: true }))).toHaveLength(0);
  });

  it("misses an enemy out of reach, behind the player or behind a wall", () => {
    expect(hits(run(duel(meleeTuning.reachMeters + 0.4), STRIKE, { melee: true }))).toEqual([]);
    expect(hits(run(duel(1.2), STRIKE, { melee: true, yaw: Math.PI }))).toEqual([]);
    const wall: Level = { ...flatLevel, id: "wall", boxes: [...flatLevel.boxes, { kind: "wall", min: [-3, 0, 4.2], max: [3, 3, 4.4] }] };
    const events = run(duel(1.4, wall), STRIKE, { melee: true });
    expect(swings(events)).toEqual([{ type: "melee", player: ATTACKER, hit: false }]);
    expect(hits(events)).toEqual([]);
  });

  it("swings once for each press and waits for the cooldown", () => {
    const simulation = duel(1.2);
    expect(swings(run(simulation, 0.3, { melee: true }))).toHaveLength(1);
    run(simulation, TICK_SECONDS);
    // A new press before the end of the cooldown does nothing.
    expect(swings(run(simulation, STRIKE, { melee: true }))).toHaveLength(0);
    run(simulation, meleeTuning.cooldownSeconds);
    expect(swings(run(simulation, STRIKE, { melee: true }))).toHaveLength(1);
    expect(playerOf(simulation, ATTACKER).meleeCount).toBe(2);
  });

  it("works during a reload and does not stop it", () => {
    const simulation = duel(1.2);
    // One shot to the side (a head shot would kill the victim), then a reload.
    run(simulation, TICK_SECONDS, { fire: true, yaw: Math.PI / 2 });
    run(simulation, TICK_SECONDS * 2, { reload: true });
    const reloading = playerOf(simulation, ATTACKER).reloadTicks;
    expect(reloading).toBeGreaterThan(0);
    const events = run(simulation, STRIKE, { melee: true });
    expect(hits(events)).toHaveLength(1);
    expect(playerOf(simulation, ATTACKER).reloadTicks).toBeLessThan(reloading);
  });

  it("does not fire for a moment after a swing", () => {
    const simulation = duel(3);
    run(simulation, TICK_SECONDS, { melee: true });
    expect(run(simulation, meleeTuning.recoverSeconds - 2 * TICK_SECONDS, { fire: true }).some((event) => event.type === "shot")).toBe(false);
    expect(run(simulation, 0.2, { fire: true }).some((event) => event.type === "shot")).toBe(true);
  });

  it("is an input that the server accepts only as a boolean", () => {
    const input = { ...makeInput(), melee: true };
    expect(parseClientMessage({ type: "input", input })).toEqual({ type: "input", input });
    expect(parseClientMessage({ type: "input", input: { ...input, melee: "yes" } })).toBeUndefined();
  });
});
