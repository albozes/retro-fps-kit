// The client moves the own player at once, before the server answers. A game with a moving thing (a train, a lift) moves
// that thing at once too, with a prediction from `game/client/predict.ts`. The match connection (net/gameSession.ts) calls it.
import type { Level, PlayerState, RemotePlayer, ServerMessage } from "@kit/sim";

export type Snapshot = Extract<ServerMessage, { type: "snapshot" }>;

/** The feet of a body. A prediction moves it in place. */
export interface Body {
  x: number;
  y: number;
  z: number;
}

/** The two snapshots around the time that the other players show, and the share of the way between them. */
export interface Past {
  readonly before: Snapshot;
  readonly after: Snapshot;
  readonly part: number;
}

/** The inputs that the server did not use yet run again after each snapshot. */
export interface Replay {
  /** The level with the moving thing at its place in the replay. */
  readonly level: Level;
  /** One tick: the thing moves and carries the player. It runs before the input, as on the server. */
  step(player: PlayerState): void;
  /** Moves a body of the snapshot along to the place of the thing in the replay. */
  carry(body: Body): void;
  /** The replay is over: the shown thing goes near its place in the replay, and takes the player along. */
  end(player: PlayerState): void;
}

/** A moving thing in one match. `fraction`: the part of the way between the last two ticks, for a frame between them. */
export interface Prediction {
  /** The level with the thing at its predicted place, for movement and raycasts. */
  readonly level: Level;
  /** Starts the replay after a snapshot. */
  replay(snapshot: Snapshot): Replay;
  /** One tick: the thing moves and carries the own player. It gives the yaw that the player turned with it. */
  step(player: PlayerState): number;
  /** Moves a body of the snapshot along to the place of the thing now. */
  carry(body: Body, snapshot: Snapshot): void;
  /** Moves another player from the past to where the thing shows. */
  shownPlayer(player: RemotePlayer, past: Past, fraction: number): RemotePlayer;
  /** The same for another body from the past. It gives the yaw that the body turned. */
  shownBody(body: Body, past: Past, fraction: number): number;
  /** Moves the place of an item of the snapshot to where the thing shows. */
  shownItem(place: Body, snapshot: Snapshot, fraction: number): void;
}
