// A room: the group that plays together under one code. It has a lobby, a leader, and one match after the other.
// It runs in the browser of the host (`net/roomWorker.ts`) or on the Node server of a local network.
import { hasCharacter, hasWeapon } from "./catalog.ts";
import tuning from "@game/data/world.json" with { type: "json" };
import { getLevel } from "./level.ts";
import { createMatchHost } from "./matchHost.ts";
import type { MatchFlags, MatchHost } from "./matchHost.ts";
import { PROTOCOL_VERSION, parseClientMessage } from "./protocol.ts";
import type { ClientMessage, RefuseReason, ServerMessage, Transport } from "./protocol.ts";
import { DEFAULT_CHARACTER, getCharacter } from "./catalog.ts";
import { isTeamMode, roomPoints, versusDefaults } from "./versus.ts";
import type { VersusSetup } from "./versus.ts";

export interface RoomMember {
  readonly id: number;
  readonly name: string;
  readonly character: string;
  /** The costume color: the place in the room, 0 to 3. 0 is the normal look. A member keeps it with each character. */
  readonly costume: number;
  readonly weapon: string;
  /** The id in the running or last match. */
  readonly player?: number;
  readonly total: RoomTotal;
}

/** The scoreboard of a room: all finished matches of a member together. */
export interface RoomTotal {
  readonly matches: number;
  readonly wins: number;
  readonly points: number;
}

export interface RoomState {
  readonly you: number;
  /** The member who picks the rules and starts the match: the one who is in the room for the longest time. */
  readonly leader: number;
  readonly members: readonly RoomMember[];
  readonly setup: VersusSetup;
  /** A match runs, or its results show. */
  readonly playing: boolean;
}

interface Member {
  id: number;
  name: string;
  character: string;
  costume: number;
  weapon: string;
  player?: number | undefined;
  total: RoomTotal;
  readonly transport: Transport<ServerMessage, unknown>;
  /** The way into the match of this round. */
  toMatch?: ((message: unknown) => void) | undefined;
  leaveMatch?: (() => void) | undefined;
}

export interface Room {
  connect(transport: Transport<ServerMessage, unknown>): void;
  advance(elapsedSeconds: number): void;
  memberCount(): number;
}

/** `teamMode`: the mode of `modes.json` for a team mission. Tests give another one. `flags`: the debug launch flags of the host. */
export function createRoom(teamMode = "coop", flags: MatchFlags = {}): Room {
  /** In the order of their arrival. The first one leads. */
  const members: Member[] = [];
  let setup = versusDefaults;
  let match: MatchHost | undefined;
  let nextId = 1;
  /** The running match is on the scoreboard already. */
  let counted = false;
  /** The totals of the friends who left. A friend with the same name who comes back gets them again. */
  const left = new Map<string, RoomTotal>();

  /** The first costume color that no member wears. A new member takes the place of a member who left. */
  function freeCostume(): number {
    const worn = members.map(({ costume }) => costume);
    let costume = 0;
    while (worn.includes(costume)) costume += 1;
    return costume;
  }

  function tell(): void {
    const list = members.map(({ id, name, character, costume, weapon, player, total }) => ({ id, name, character, costume, weapon, total, ...(player === undefined ? {} : { player }) }));
    for (const member of members) {
      member.transport.send({ type: "room", room: { you: member.id, leader: members[0]!.id, members: list, setup, playing: match !== undefined } });
    }
  }

  function enterMatch(member: Member): void {
    member.toMatch = undefined;
    member.leaveMatch = undefined;
    match!.connect({
      send: (message) => {
        if (message.type === "welcome") member.player = message.playerId;
        member.transport.send(message);
      },
      close: () => member.transport.close(),
      onMessage: (listener) => void (member.toMatch = listener),
      onClose: (listener) => void (member.leaveMatch = listener),
    });
    const { name, character, costume, weapon } = member;
    member.toMatch!({ type: "join", version: PROTOCOL_VERSION, name, character, costume, weapon } satisfies ClientMessage);
  }

  /** Puts a finished match on the scoreboard, one time. */
  function count(): void {
    const versus = counted ? undefined : match?.versus();
    if (!versus?.over) return;
    counted = true;
    for (const member of members) {
      if (member.player === undefined || !versus.scores.some(({ id }) => id === member.player)) continue;
      const { points, won } = roomPoints(versus, member.player);
      const { matches, wins, points: before } = member.total;
      member.total = { matches: matches + 1, wins: wins + (won ? 1 : 0), points: before + points };
    }
    tell();
  }

  function endMatch(): void {
    match = undefined;
    for (const member of members) member.toMatch = member.leaveMatch = member.player = undefined;
    counted = false;
  }

  return {
    connect(transport) {
      let own: Member | undefined;
      const refuse = (reason: RefuseReason) => {
        transport.send({ type: "refused", reason });
        transport.close();
      };
      transport.onMessage((raw) => {
        const message = parseClientMessage(raw);
        if (!message) return refuse("badMessage");
        if (message.type === "join") {
          if (own) return;
          if (message.version !== PROTOCOL_VERSION) return refuse("version");
          if (members.length >= tuning.maxPlayers) return refuse("full");
          const character = message.character ?? DEFAULT_CHARACTER;
          if (!hasCharacter(character)) return refuse("badMessage");
          const weapon = message.weapon ?? getCharacter(character).weapon;
          if (!hasWeapon(weapon)) return refuse("badMessage");
          const name = message.name || `Player ${nextId}`;
          own = { id: nextId, name, character, costume: freeCostume(), weapon, transport, total: left.get(name) ?? { matches: 0, wins: 0, points: 0 } };
          left.delete(name);
          nextId += 1;
          members.push(own);
          tell();
          if (match) {
            enterMatch(own);
            tell();
          }
          return;
        }
        if (!own) return refuse("badMessage");
        if (message.type === "input") return own.toMatch?.(message);
        if (message.type === "choose") {
          if (!hasCharacter(message.character) || !hasWeapon(message.weapon)) return refuse("badMessage");
          own.character = message.character;
          own.weapon = message.weapon;
          return tell();
        }
        if (own !== members[0]) return;
        // The rules and the start wait for the end of a running match. The way back to the lobby works always.
        const running = match !== undefined && !match.versus()?.over;
        if (message.type === "lobby") {
          endMatch();
          return tell();
        }
        if (running) return;
        if (message.type === "setup") {
          setup = message.setup;
          return tell();
        }
        endMatch();
        match = createMatchHost(getLevel(setup.level), isTeamMode(setup.mode) ? teamMode : "versus", setup.difficulty, { ...flags, versus: setup });
        tell();
        for (const member of members) enterMatch(member);
        // The members have their ids in the match now.
        tell();
      });
      transport.onClose(() => {
        const index = own ? members.indexOf(own) : -1;
        if (index < 0) return;
        members.splice(index, 1);
        left.set(own!.name, own!.total);
        own!.leaveMatch?.();
        if (members.length === 0) endMatch();
        tell();
      });
    },
    advance(elapsedSeconds) {
      match?.advance(elapsedSeconds);
      count();
    },
    memberCount: () => members.length,
  };
}
