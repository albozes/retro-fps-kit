import tuning from "@game/data/world.json" with { type: "json" };
import { TICK_RATE, createFixedClock } from "./fixedClock.ts";
import type { Level } from "./level.ts";
import { shownAngles } from "./player.ts";
import type { PlayerState } from "./player.ts";
import { modules } from "./module.ts";
import type { BodyAct, ModuleState } from "./module.ts";
import { hasCharacter, hasWeapon } from "./catalog.ts";
import { PROTOCOL_VERSION, parseClientMessage } from "./protocol.ts";
import type { RefuseReason, RemotePlayer, ServerMessage, Transport } from "./protocol.ts";
import { DEFAULT_DIFFICULTY } from "./bot.ts";
import { DEFAULT_MODE, getMode } from "./modes.ts";
import { createSimulation } from "./simulation.ts";
import type { GameEvent } from "./simulation.ts";
import { createVersus, versusSimulation } from "./versus.ts";
import type { VersusSetup, VersusState } from "./versus.ts";

export interface MatchHost {
  connect(transport: Transport<ServerMessage, unknown>): void;
  /** Runs the match for the elapsed time. */
  advance(elapsedSeconds: number): void;
  playerCount(): number;
  /** The state of a versus match. */
  versus(): VersusState | undefined;
}

function toRemote(player: PlayerState, bot: boolean, calm: boolean, act: BodyAct | undefined): RemotePlayer {
  const { id, character, weapon, x, y, z, vx, vz, onGround, crouch, alive, health, reloadTicks } = player;
  const { yaw, pitch } = shownAngles(player);
  // The client plays the animations from the speed, the ground contact, the crouch and the reload time.
  const remote = { id, character, weapon, x, y, z, vx, vz, onGround, yaw, pitch, crouch, alive, health, reloadTicks };
  const { costume, reload } = player;
  if (!bot) return { ...remote, ...(costume && { costume }), ...(reload !== undefined && { reload }) };
  const shown = act ? { ...remote, act } : remote;
  return calm ? { ...shown, bot: true, calm: true } : { ...shown, bot: true };
}

/** Bot ids start here. Each restart gives new ids, so a client does not show a new bot with the death of an old one. */
const FIRST_BOT_ID = 10_000;

/** A copy of the state of the rule modules. The modules change their state in the next tick. */
function copyState(state: ModuleState): ModuleState {
  const copy = (value: unknown) => (Array.isArray(value) ? value.map((one) => ({ ...one })) : { ...(value as object) });
  return Object.fromEntries(Object.entries(state).map(([key, value]) => [key, copy(value)]));
}

/** The launch flags of a match. A rule module can add its own (`module.ts`). */
export interface MatchFlags {
  /** The match of a room with these rules: players against players (mode `versus`), or one team (mode `coop`). */
  readonly versus?: VersusSetup;
  /** Debug launch flag `ammo=endless`. */
  readonly ammo?: "endless";
}

/** The debug launch flags of the rules, from the address of the page. */
export const launchFlags = (query: { get(name: string): string | null }): MatchFlags =>
  Object.assign(query.get("ammo") === "endless" ? { ammo: "endless" } : {}, ...modules().map((module) => module.flags?.((name) => query.get(name) ?? undefined)));

/**
 * Runs one match for a group of connections. The Node server and the single player worker use it.
 * `mode` is an id of `data/modes.json`, `difficulty` an id of the difficulties in `data/bots.json`.
 */
export function createMatchHost(level: Level, mode = DEFAULT_MODE, difficulty = DEFAULT_DIFFICULTY, flags: MatchFlags = {}): MatchHost {
  const rules = getMode(mode);
  const simulation = createSimulation(level, {
    difficulty,
    ...(rules.endlessAmmo || flags.ammo === "endless" ? { endlessAmmo: true } : {}),
    ...(rules.regenerate ? { regenerate: rules.regenerate } : {}),
    ...(rules.checkpoints ? { checkpoints: rules.checkpoints } : {}),
    ...(rules.cleanup ? { cleanup: rules.cleanup } : {}),
    ...(rules.mission ? { mission: true } : {}),
    ...(rules.carry === undefined ? {} : { carry: rules.carry }),
    ...(rules.team ? { team: rules.team } : flags.versus ? { versus: versusSimulation(flags.versus) } : {}),
    ...Object.assign({}, ...modules().map((module) => module.options?.(rules, flags))),
  });
  const versus = flags.versus && createVersus(flags.versus, simulation);
  const clock = createFixedClock();
  const members = new Map<number, Transport<ServerMessage, unknown>>();
  let nextId = 1;
  let nextBotId = FIRST_BOT_ID;
  let restartTick: number | undefined;
  let pending: GameEvent[] = [];
  /** The mission clock starts when the first player joins. A restart after all players are down is a retry. */
  let startTick = 0;
  let retries = 0;
  /** The enemies that the players took down in this mission. */
  let takenDown = 0;

  function addBots(): void {
    if (!rules.aiEnemies) return;
    for (const enemy of level.enemies ?? []) {
      if (enemy.action !== undefined) continue;
      simulation.addBot(nextBotId, enemy);
      nextBotId += 1;
    }
  }

  function removeBots(): void {
    // Also the ones that a rule module added.
    for (const { id } of [...simulation.players()]) if (simulation.isBot(id)) simulation.removePlayer(id);
  }

  /** A mission: when all players are down, the bots come back at their posts just before the players respawn. */
  function watchPlayers(events: readonly GameEvent[]): void {
    if (!rules.restartWhenAllPlayersDown || members.size === 0) return;
    const killedPlayer = events.some(
      (event) => (event.type === "hit" && event.killed && members.has(event.victim)) || (event.type === "drown" && members.has(event.player)),
    );
    const humans = simulation.players().filter((player) => members.has(player.id));
    if (killedPlayer && restartTick === undefined && humans.every((player) => !player.alive)) {
      restartTick = simulation.tick() + Math.max(1, Math.min(...humans.map((player) => player.respawnTicks)) - 1);
    }
    if (restartTick !== undefined && simulation.tick() >= restartTick) {
      restartTick = undefined;
      retries += 1;
      if (rules.checkpoints) {
        simulation.resetBots();
      } else {
        removeBots();
        addBots();
      }
    }
  }

  function sendSnapshots(): void {
    const players = simulation.players();
    const cleanup = simulation.cleanup();
    const extras = simulation.extras();
    const objects = simulation.objects();
    for (const you of players) {
      members.get(you.id)?.send({
        type: "snapshot",
        tick: simulation.tick(),
        acknowledged: simulation.acknowledged(you.id),
        you,
        others: players.filter((player) => player !== you).map((player) => toRemote(player, simulation.isBot(player.id), simulation.botMode(player.id) === "guard", simulation.act(player.id))),
        events: pending,
        items: simulation.items(),
        ...(cleanup ? { cleanup } : {}),
        ...(versus ? { versus: versus.state() } : {}),
        ...(objects.length > 0 ? { objects: [...objects] } : {}),
        ...copyState(extras),
      });
    }
    pending = [];
  }

  return {
    connect(transport) {
      let id: number | undefined;

      const refuse = (reason: RefuseReason) => {
        transport.send({ type: "refused", reason });
        transport.close();
      };

      transport.onMessage((raw) => {
        const message = parseClientMessage(raw);
        if (!message) return refuse("badMessage");
        // Room messages mean nothing inside of a match.
        if (message.type !== "input" && message.type !== "join") return;
        if (message.type === "input") {
          if (id !== undefined) simulation.queueInput(id, message.input);
          return;
        }
        if (id !== undefined) return;
        if (message.version !== PROTOCOL_VERSION) return refuse("version");
        if (members.size >= tuning.maxPlayers) return refuse("full");
        if (message.weapon !== undefined && !hasWeapon(message.weapon)) return refuse("badMessage");
        if (message.character !== undefined && !hasCharacter(message.character)) return refuse("badMessage");
        id = nextId;
        nextId += 1;
        members.set(id, transport);
        simulation.addPlayer(id, versus ? versus.join(id, message.name, message.weapon) : message.weapon, message.character, undefined, message.costume);
        // The first player starts the mission.
        if (members.size === 1) {
          addBots();
          startTick = simulation.tick();
          retries = 0;
          takenDown = 0;
          simulation.resetMission();
        }
        transport.send({ type: "welcome", playerId: id, level: level.id });
      });

      transport.onClose(() => {
        if (id === undefined) return;
        members.delete(id);
        versus?.leave(id);
        simulation.removePlayer(id);
        // The last player leaves: the next player gets a fresh mission.
        if (members.size === 0) {
          removeBots();
          restartTick = undefined;
        }
      });
    },
    advance(elapsedSeconds) {
      for (let due = clock.advance(elapsedSeconds); due > 0; due -= 1) {
        const events = simulation.step();
        pending.push(...events);
        for (const event of events) {
          if (event.type === "hit" && event.killed && simulation.isBot(event.victim)) takenDown += 1;
          if (event.type !== "goal") continue;
          const seconds = (simulation.tick() - startTick) / TICK_RATE;
          const gotAway = simulation.gotAway();
          pending.push({ type: "won", player: event.player, seconds, retries, ...(gotAway === undefined ? {} : { enemies: { takenDown, gotAway } }) });
        }
        watchPlayers(events);
        versus?.step(events);
        if (simulation.tick() % tuning.snapshotEveryTicks === 0) sendSnapshots();
      }
    },
    playerCount: () => members.size,
    versus: () => versus?.state(),
  };
}
