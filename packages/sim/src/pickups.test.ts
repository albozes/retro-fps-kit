import { describe, expect, it } from "vitest";
import { getWeapon } from "./catalog.ts";
import { TICK_RATE, TICK_SECONDS, secondsToTicks } from "./fixedClock.ts";
import { checkLevel } from "./level.ts";
import type { Level, LevelEnemy } from "./level.ts";
import { createMatchHost } from "./matchHost.ts";
import { crateRollWeapon, crateWeapon, itemInReach, levelItems, pickups } from "./pickups.ts";
import type { PlayerInput } from "./player.ts";
import { PROTOCOL_VERSION } from "./protocol.ts";
import type { ServerMessage } from "./protocol.ts";
import { createSimulation } from "./simulation.ts";
import type { GameEvent, Simulation } from "./simulation.ts";
import { flatLevel, makeInput, playerOf } from "./testHelpers.ts";

const HUMAN = 1;
const BOT = 100;

/** The flat level with a weapon spot and a lucky crate in front of the first spawn point (0, 0, 5), which looks to -z. */
const itemLevel: Level = {
  ...flatLevel,
  id: "items",
  weaponSpots: [{ name: "WEAPON_1", position: [0, 0, 4], yaw: 0, weapon: "wrench" }],
  luckyCrates: [{ name: "CRATE_1", position: [6, 0, 5], yaw: 0 }],
};

function run(simulation: Simulation, seconds: number, input: Partial<PlayerInput> = {}): GameEvent[] {
  const events: GameEvent[] = [];
  for (let i = 0; i < Math.max(1, Math.round(seconds * TICK_RATE)); i += 1) {
    simulation.queueInput(HUMAN, makeInput(input));
    events.push(...simulation.step());
  }
  return events;
}

/** One press of `interact`, then the release. */
function press(simulation: Simulation, input: Partial<PlayerInput> = {}): GameEvent[] {
  return [...run(simulation, TICK_SECONDS, { ...input, interact: true }), ...run(simulation, TICK_SECONDS, input)];
}

const swaps = (events: GameEvent[]) => events.filter((event) => event.type === "swap");

describe("weapon items", () => {
  it("starts with the weapon spots and lucky crates of the level", () => {
    expect(levelItems(itemLevel)).toEqual([
      { id: 1, kind: "spot", position: [0, 0, 4], yaw: 0, weapon: "wrench", home: "wrench" },
      { id: 2, kind: "crate", position: [6, 0, 5], yaw: 0, phase: "ready" },
    ]);
    expect(levelItems(flatLevel)).toEqual([]);
  });

  it("refuses a level with a weapon spot of an unknown weapon", () => {
    expect(() => checkLevel({ ...itemLevel, weaponSpots: [{ name: "WEAPON_1", position: [0, 0, 0], yaw: 0, weapon: "no-gun" }] })).toThrow(
      /unknown weapon "no-gun"/,
    );
  });

  it("offers the item in reach that the player faces, and never the weapon in the hand", () => {
    const items = levelItems(itemLevel);
    const player = { x: 0, y: 0, z: 5, yaw: 0, weapon: "blaster" };
    expect(itemInReach(items, player)).toMatchObject({ action: "take", weapon: "wrench" });
    expect(itemInReach(items, { ...player, weapon: "wrench" })).toBeUndefined();
    expect(itemInReach(items, { ...player, z: 5 + pickups.reachMeters + 0.5 })).toBeUndefined();
    expect(itemInReach(items, { ...player, x: 5.5 })).toMatchObject({ action: "open" });
  });
});

describe("the weapon swap", () => {
  it("swaps at a weapon spot, leaves the old weapon at the feet, and the spot shows its weapon again", () => {
    const simulation = createSimulation(itemLevel, { carry: 1 });
    simulation.addPlayer(HUMAN, "blaster");
    run(simulation, 0.2);
    const events = press(simulation);
    expect(swaps(events)).toEqual([{ type: "swap", player: HUMAN, weapon: "wrench", left: "blaster" }]);
    const player = playerOf(simulation, HUMAN);
    expect(player).toMatchObject({ weapon: "wrench", ammo: getWeapon("wrench").magazine, reloadTicks: 0 });
    const spot = simulation.items().find((item) => item.kind === "spot")!;
    expect(spot.weapon).toBeUndefined();
    const left = simulation.items().find((item) => item.kind === "loose")!;
    expect(left).toMatchObject({ weapon: "blaster", position: [player.x, player.y, player.z] });

    // The player can take the old weapon back: the swap leaves the wrench there.
    const back = press(simulation, { pitch: -1 });
    expect(swaps(back)).toEqual([expect.objectContaining({ weapon: "blaster", left: "wrench" })]);

    run(simulation, pickups.spotRespawnSeconds);
    expect(simulation.items().find((item) => item.kind === "spot")!.weapon).toBe("wrench");
  });

  it("a mission: interact uses the item", () => {
    const simulation = createSimulation(itemLevel, { mission: true, carry: 1 });
    simulation.addPlayer(HUMAN, "blaster");
    run(simulation, 0.1);
    const events = press(simulation);
    expect(swaps(events)).toHaveLength(1);
  });

  it("makes no swap for a player out of reach", () => {
    const simulation = createSimulation(itemLevel, { carry: 1 });
    simulation.addPlayer(HUMAN, "blaster");
    run(simulation, 0.5, { moveForward: -1 });
    expect(swaps(press(simulation))).toEqual([]);
    expect(playerOf(simulation, HUMAN).weapon).toBe("blaster");
  });

  it("removes a left weapon after its time", () => {
    const simulation = createSimulation(itemLevel, { carry: 1 });
    simulation.addPlayer(HUMAN, "blaster");
    press(simulation);
    expect(simulation.items().filter((item) => item.kind === "loose")).toHaveLength(1);
    run(simulation, pickups.leftSeconds + 0.1, { moveForward: -1 });
    expect(simulation.items().filter((item) => item.kind === "loose")).toHaveLength(0);
  });
});

describe("weapons of downed guards", () => {
  it("drops the weapon of a guard where it goes down, for a limited time", () => {
    const enemy: LevelEnemy = { name: "SPAWN_ENEMY_1", position: [0, 0, -2], yaw: 0, character: "opponent" };
    const simulation = createSimulation({ ...flatLevel, enemies: [enemy] });
    simulation.addPlayer(HUMAN, "blaster");
    simulation.addBot(BOT, enemy);
    const guardWeapon = playerOf(simulation, BOT).weapon;
    let killed = false;
    for (let i = 0; i < 6 * TICK_RATE && !killed; i += 1) {
      const guard = playerOf(simulation, BOT);
      const pitch = Math.atan2(1.1 - 1.6, Math.hypot(guard.x, guard.z - 5));
      const yaw = Math.atan2(-guard.x, -(guard.z - 5));
      killed = run(simulation, TICK_SECONDS, { fire: true, yaw, pitch }).some((event) => event.type === "hit" && event.victim === BOT && event.killed);
    }
    expect(killed).toBe(true);
    const drop = simulation.items().find((item) => item.kind === "loose");
    expect(drop).toMatchObject({ weapon: guardWeapon });
    run(simulation, pickups.dropSeconds + 0.1);
    expect(simulation.items().find((item) => item.kind === "loose")).toBeUndefined();
  });
});

describe("the lucky crate", () => {
  /** A player 1 m in front of a crate, facing it. */
  function atCrate(weapon = "blaster") {
    const simulation = createSimulation({ ...flatLevel, id: "crate", luckyCrates: [{ name: "CRATE_1", position: [0, 0, 4], yaw: 0 }] }, { carry: 1 });
    simulation.addPlayer(HUMAN, weapon);
    const input = { yaw: 0 };
    run(simulation, 0.1, input);
    return { simulation, input };
  }

  it("rolls, offers a weapon that differs from the weapon of the opener, and rests after the swap", () => {
    const { simulation, input } = atCrate();
    const crate = () => simulation.items().find((item) => item.kind === "crate")!;
    press(simulation, input);
    expect(crate()).toMatchObject({ phase: "rolling", opener: HUMAN });
    expect(crate().weapon).toBeUndefined();
    run(simulation, pickups.luckyCrate.rollSeconds, input);
    expect(crate().phase).toBe("offer");
    const offered = crate().weapon!;
    expect(offered).not.toBe("blaster");
    expect(pickups.luckyCrate.weapons).toContain(offered);
    expect(swaps(press(simulation, input))).toEqual([expect.objectContaining({ weapon: offered, left: "blaster" })]);
    expect(crate()).toMatchObject({ phase: "rest" });
    run(simulation, pickups.luckyCrate.restSeconds, input);
    expect(crate().phase).toBe("ready");
  });

  it("rests when nobody takes the offer", () => {
    const { simulation, input } = atCrate();
    press(simulation, input);
    run(simulation, pickups.luckyCrate.rollSeconds + pickups.luckyCrate.offerSeconds, input);
    expect(simulation.items().find((item) => item.kind === "crate")).toMatchObject({ phase: "rest" });
    expect(playerOf(simulation, HUMAN).weapon).toBe("blaster");
  });

  it("chooses from the data list and never the excluded weapon", () => {
    for (let roll = 0; roll < 1; roll += 0.05) {
      expect(crateWeapon(roll, "wrench")).not.toBe("wrench");
      expect(pickups.luckyCrate.weapons).toContain(crateWeapon(roll));
    }
    const shown = new Set(Array.from({ length: 200 }, (_, tick) => crateRollWeapon(tick)));
    expect([...shown].sort()).toEqual([...pickups.luckyCrate.weapons].sort());
  });

  it("gives the same weapon in two runs of the same match", () => {
    const offers = [0, 1].map(() => {
      const { simulation, input } = atCrate();
      press(simulation, input);
      run(simulation, pickups.luckyCrate.rollSeconds, input);
      return simulation.items().find((item) => item.kind === "crate")!.weapon;
    });
    expect(offers[0]).toBe(offers[1]);
  });
});

describe("items in the snapshot", () => {
  it("sends the items to the client and they survive JSON", () => {
    const host = createMatchHost(itemLevel);
    let deliver: (message: unknown) => void = () => {};
    let snapshot: Extract<ServerMessage, { type: "snapshot" }> | undefined;
    host.connect({
      send: (message) => {
        if (message.type === "snapshot") snapshot = JSON.parse(JSON.stringify(message));
      },
      close: () => {},
      onMessage: (listener) => (deliver = listener),
      onClose: () => {},
    });
    deliver({ type: "join", version: PROTOCOL_VERSION, weapon: "blaster" });
    host.advance(TICK_SECONDS * 4);
    expect(snapshot!.items).toEqual(levelItems(itemLevel));
    deliver({ type: "input", input: makeInput({ interact: true }) });
    host.advance(TICK_SECONDS * secondsToTicks(0.1));
    expect(snapshot!.you.weapon).toBe("wrench");
    expect(snapshot!.items.find((item) => item.kind === "spot")!.weapon).toBeUndefined();
  });
});

describe("a player who carries more than one tool", () => {
  it("adds a tool to a free slot and keeps the ammo of each one", () => {
    const simulation = createSimulation(itemLevel, { carry: 2 });
    simulation.addPlayer(HUMAN, "blaster");
    run(simulation, 0.2);
    run(simulation, TICK_SECONDS, { fire: true });
    const left = playerOf(simulation, HUMAN).ammo;
    expect(left).toBeLessThan(getWeapon("blaster").magazine);
    expect(swaps(press(simulation))).toEqual([{ type: "swap", player: HUMAN, weapon: "wrench" }]);
    run(simulation, TICK_SECONDS, { slot: 0 });
    expect(playerOf(simulation, HUMAN)).toMatchObject({ weapon: "blaster", ammo: left });
  });
});
