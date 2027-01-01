import world from "@game/data/world.json" with { type: "json" };
import type { BodyAct, ModuleState } from "./module.ts";
import type { ObjectState } from "./objects.ts";
import { MAX_SLOTS } from "./tools.ts";
import type { WorldItem } from "./pickups.ts";
import { HAND_REACH } from "./player.ts";
import type { Hand, PlayerInput, PlayerState } from "./player.ts";
import type { GameEvent } from "./simulation.ts";
import type { RoomState } from "./room.ts";
import { checkSetup, cleanName } from "./versus.ts";
import type { VersusSetup, VersusState } from "./versus.ts";

/** Increase this number when a message changes. The server refuses an old client. */
export const PROTOCOL_VERSION = 24;

/**
 * The data that one player gets about another player. Without `crouch`, the player stands (menu views).
 * `bot` marks an AI enemy. The roster does not show bots. `calm` marks a bot that has not noticed a player
 * (bot mode `guard`): the client lowers its weapon and lets it look around. `act` is a move that a rule module gives
 * (`module.ts`). The client plays its clip.
 */
export type RemotePlayer = Pick<
  PlayerState,
  "id" | "character" | "weapon" | "x" | "y" | "z" | "vx" | "vz" | "onGround" | "yaw" | "pitch" | "alive" | "health" | "reloadTicks"
> &
  Partial<Pick<PlayerState, "crouch" | "costume" | "reload">> & { readonly bot?: true; readonly calm?: true; readonly act?: BodyAct };

export type ClientMessage =
  | {
      readonly type: "join";
      readonly version: number;
      /** The weapon id that the player asks for: the weapon picker of the open mission page, or the debug launch flag `?weapon=`. */
      readonly weapon?: string;
      /** The character id that the player asks for: the cast picker of the open mission page, or the debug launch flag `?character=`. */
      readonly character?: string;
      /** The costume color, only from the room to its match. */
      readonly costume?: number;
      /** The name that the other players of a room see. */
      readonly name?: string;
    }
  /** Room: another character or weapon for the next match. */
  | { readonly type: "choose"; readonly character: string; readonly weapon: string }
  /** Room, only from the leader: the rules of the next match, the start, and the way back to the lobby. */
  | { readonly type: "setup"; readonly setup: VersusSetup }
  | { readonly type: "start" }
  | { readonly type: "lobby" }
  | { readonly type: "input"; readonly input: PlayerInput };

/** The clean-up phase of a mission (`CleanupRules`). The client shows the living guards while it has this data. */
export interface CleanupState {
  /** The number of guards that hunt the players now. */
  readonly hunting: number;
}

export type RefuseReason = "full" | "version" | "badMessage";

export type ServerMessage =
  | { readonly type: "welcome"; readonly playerId: number; readonly level: string }
  /** The state of the room, after each change of it (`room.ts`). */
  | { readonly type: "room"; readonly room: RoomState }
  | { readonly type: "refused"; readonly reason: RefuseReason }
  /** With the state of the rule modules. */
  | (ModuleState & {
      readonly type: "snapshot";
      readonly tick: number;
      /** Number of the last input that the server used. */
      readonly acknowledged: number;
      readonly you: PlayerState;
      readonly others: readonly RemotePlayer[];
      /** All events since the last snapshot. */
      readonly events: readonly GameEvent[];
      /** Only during the clean-up phase. */
      readonly cleanup?: CleanupState;
      /** The weapon items in the world: weapon spots, loose weapons and lucky crates (`pickups.ts`). */
      readonly items: readonly WorldItem[];
      /** Only in a level with objects: their state, in the order of `levelObjects` (`objects.ts`). */
      readonly objects?: readonly ObjectState[];
      /** Only in a match of a room: the score, the clock and the film. */
      readonly versus?: VersusState;
    });

/** One connection between a client and a match host. It hides WebSocket, WebRTC and Web Worker. */
export interface Transport<Out, In> {
  send(message: Out): void;
  close(): void;
  onMessage(listener: (message: In) => void): void;
  onClose(listener: () => void): void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function inRange(value: unknown, limit: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= limit;
}

function parseHand(value: unknown): Hand | undefined {
  if (!isRecord(value)) return undefined;
  const { x, y, z, yaw, pitch } = value;
  if (!inRange(x, HAND_REACH) || !inRange(y, HAND_REACH) || !inRange(z, HAND_REACH)) return undefined;
  if (!inRange(yaw, 1e6) || !inRange(pitch, Math.PI / 2)) return undefined;
  return { x, y, z, yaw, pitch };
}

function parseInput(value: unknown): PlayerInput | undefined {
  if (!isRecord(value)) return undefined;
  const { sequence, moveRight, moveForward, yaw, pitch, jump, fire, reload, run, crouch, viewTick, interact, melee, heal, special, slot, hand } = value;
  if (!Number.isSafeInteger(sequence) || (sequence as number) < 1) return undefined;
  if (!inRange(moveRight, 1) || !inRange(moveForward, 1)) return undefined;
  if (!inRange(yaw, 1e6) || !inRange(pitch, 10)) return undefined;
  if (!inRange(viewTick, Number.MAX_SAFE_INTEGER)) return undefined;
  const aim = parseHand(hand);
  if (hand !== undefined && !aim) return undefined;
  const buttons = [jump, fire, reload, run, crouch];
  if (!buttons.every((button) => typeof button === "boolean")) return undefined;
  if (interact !== undefined && typeof interact !== "boolean") return undefined;
  if (melee !== undefined && typeof melee !== "boolean") return undefined;
  if (heal !== undefined && typeof heal !== "boolean") return undefined;
  if (special !== undefined && typeof special !== "boolean") return undefined;
  if (slot !== undefined && !(Number.isInteger(slot) && (slot as number) >= 0 && (slot as number) < MAX_SLOTS)) return undefined;
  return {
    sequence: sequence as number,
    moveRight,
    moveForward,
    yaw,
    pitch,
    jump: jump as boolean,
    fire: fire as boolean,
    reload: reload as boolean,
    run: run as boolean,
    crouch: crouch as boolean,
    viewTick,
    ...(interact === undefined ? {} : { interact }),
    ...(melee === undefined ? {} : { melee }),
    ...(heal === undefined ? {} : { heal }),
    ...(special === undefined ? {} : { special }),
    ...(slot === undefined ? {} : { slot: slot as number }),
    ...(aim === undefined ? {} : { hand: aim }),
  };
}

/** Checks a message from a client. A client is not trusted. It gives `undefined` for a bad message. */
export function parseClientMessage(value: unknown): ClientMessage | undefined {
  if (!isRecord(value)) return undefined;
  if (value.type === "join") {
    if (!Number.isSafeInteger(value.version)) return undefined;
    const join: { type: "join"; version: number; weapon?: string; character?: string; costume?: number; name?: string } = {
      type: "join",
      version: value.version as number,
    };
    for (const key of ["weapon", "character"] as const) {
      const field = value[key];
      if (field === undefined) continue;
      if (typeof field !== "string" || field.length > 64) return undefined;
      join[key] = field;
    }
    if (value.costume !== undefined) {
      if (!Number.isSafeInteger(value.costume) || (value.costume as number) < 0 || (value.costume as number) >= world.maxPlayers) return undefined;
      join.costume = value.costume as number;
    }
    if (value.name !== undefined) {
      const name = cleanName(value.name);
      if (name === undefined) return undefined;
      join.name = name;
    }
    return join;
  }
  if (value.type === "start" || value.type === "lobby") return { type: value.type };
  if (value.type === "setup") {
    const setup = checkSetup(value.setup);
    return setup && { type: "setup", setup };
  }
  if (value.type === "choose") {
    const { character, weapon } = value;
    if (typeof character !== "string" || typeof weapon !== "string" || character.length > 64 || weapon.length > 64) return undefined;
    return { type: "choose", character, weapon };
  }
  if (value.type === "input") {
    const input = parseInput(value.input);
    return input && { type: "input", input };
  }
  return undefined;
}
