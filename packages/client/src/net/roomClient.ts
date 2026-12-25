// The player side of a room: the lobby state, and one connection for each match (`createGameSession` uses it).
import { PROTOCOL_VERSION } from "@kit/sim";
import type { ClientMessage, RoomState, ServerMessage, Transport, VersusSetup } from "@kit/sim";
import type { Loadout } from "../ui/loadout.ts";

export interface RoomClient {
  readonly state: RoomState | undefined;
  /** The connection of the next match. The welcome of a match that started already is not lost. */
  matchTransport(): Transport<ClientMessage, ServerMessage>;
  choose(loadout: Loadout): void;
  setup(setup: VersusSetup): void;
  start(): void;
  toLobby(): void;
  leave(): void;
}

export interface RoomClientListener {
  onState(state: RoomState): void;
  /** A match started, or this player came into a running match. */
  onMatch(level: string): void;
}

export function createRoomClient(transport: Transport<ClientMessage, ServerMessage>, player: Loadout & { readonly name: string }, listener: RoomClientListener): RoomClient {
  let state: RoomState | undefined;
  let toMatch: ((message: ServerMessage) => void) | undefined;
  let welcome: ServerMessage | undefined;
  transport.onMessage((message) => {
    if (message.type === "room") {
      state = message.room;
      listener.onState(state);
    } else if (message.type === "welcome") {
      welcome = message;
      toMatch = undefined;
      listener.onMatch(message.level);
    } else toMatch?.(message);
  });
  transport.send({ type: "join", version: PROTOCOL_VERSION, ...player });
  return {
    get state() {
      return state;
    },
    matchTransport() {
      let own: ((message: ServerMessage) => void) | undefined;
      return {
        // The room joined the match for this player already.
        send: (message) => void (message.type === "input" && toMatch === own && transport.send(message)),
        close: () => void (toMatch === own && (toMatch = undefined)),
        onMessage(tell) {
          toMatch = own = tell;
          if (welcome) queueMicrotask(() => own === toMatch && tell(welcome!));
        },
        onClose: () => {},
      };
    },
    choose: ({ character, weapon }) => transport.send({ type: "choose", character, weapon }),
    setup: (setup) => transport.send({ type: "setup", setup }),
    start: () => transport.send({ type: "start" }),
    toLobby: () => transport.send({ type: "lobby" }),
    leave: () => transport.close(),
  };
}
