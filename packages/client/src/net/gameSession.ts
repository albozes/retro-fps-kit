import { PROTOCOL_VERSION, TICK_RATE, aimsAtTarget, clamp, getLevel, getWeapon, objectLevel, stepPlayer, wrapAngle } from "@kit/sim";
import { predict } from "@game/data/client/predict.ts";
import type { AimTest, CleanupState, ClientMessage, GameEvent, Level, PlayerInput, PlayerState, RefuseReason, RemotePlayer, ServerMessage, VersusState, WorldItem, Transport, ObjectLevel, ObjectState } from "@kit/sim";
import tuning from "@game/data/view/network.json" with { type: "json" };
import type { Body, Past, Prediction, Snapshot } from "../prediction.ts";

export type SessionEnd = RefuseReason | "lost";

export interface SessionListener {
  onEvent(event: GameEvent): void;
  onEnd(reason: SessionEnd): void;
}

export interface GameSession {
  /** Gives `undefined` until the first snapshot arrives. */
  player(): PlayerState | undefined;
  level(): Level | undefined;
  /** Runs one tick of the own player and sends the input. It gives `true` for a shot. */
  step(actions: Omit<PlayerInput, "sequence" | "viewTick">, now: number): boolean;
  /** Gives the position of the own player for a frame between two ticks. */
  viewPosition(fraction: number): { x: number; y: number; z: number };
  /** Reduces the visible error after a correction from the server. */
  settle(elapsedSeconds: number): void;
  /**
   * Gives the other players, a short time in the past. A player on a moving thing is at its place of the thing in
   * the frame (`fraction` as in `viewPosition`).
   */
  others(now: number, fraction?: number): RemotePlayer[];
  /** The two snapshots around the time that the other players show, for the view of a module. Undefined before the first one. */
  past(now: number): Past | undefined;
  /** The newest snapshot, with the fields of the rule modules (`ModuleState` in the sim). */
  newest(): Snapshot | undefined;
  /** The moving thing of the level (`game/client/predict.ts`), or undefined. */
  prediction(): Prediction | undefined;
  /** The clean-up phase of a mission, or undefined before it. */
  cleanup(): CleanupState | undefined;
  /** The score and the clock of a versus match (`versus.ts` in the sim). */
  versus(): VersusState | undefined;
  /** The tick of the newest snapshot of the match, or undefined before the first one. */
  tick(): number | undefined;
  /** The weapon items of the newest snapshot (`pickups.ts` in the sim). Empty before the first snapshot. */
  /** The loose weapons. An item on a moving thing shows with it, as the players do. */
  items(fraction?: number): readonly WorldItem[];
  /** The level with its moving thing at the predicted place, for movement and raycasts. Without one it is the same as `level()`. */
  levelNow(): Level | undefined;
  /** The state of each object of the level in the newest snapshot (`objects.ts` in the sim), or undefined in a level without objects. */
  objects(): readonly ObjectState[] | undefined;
  /** The yaw change of the moving thing that carried the own player in the last step (0 off it). */
  turn(): number;
  /** Gives the distance of the last correction in meters. */
  lastCorrection(): number;
  close(): void;
}

function blend(a: RemotePlayer, b: RemotePlayer, part: number): RemotePlayer {
  // A new spawn or a large distance is not a movement. Do not draw a move across the room. A dead body moves too: a
  // train carries it (enemies who were shot on the train "jiggled around").
  if ((!a.alive && b.alive) || Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) > tuning.teleportMeters) return b;
  return {
    ...b,
    x: a.x + (b.x - a.x) * part,
    y: a.y + (b.y - a.y) * part,
    z: a.z + (b.z - a.z) * part,
    vx: a.vx + (b.vx - a.vx) * part,
    vz: a.vz + (b.vz - a.vz) * part,
    yaw: a.yaw + wrapAngle(b.yaw - a.yaw) * part,
    pitch: a.pitch + (b.pitch - a.pitch) * part,
  };
}

/** The client side of a match: prediction of the own player and interpolation of the other players. */
export function createGameSession(
  transport: Transport<ClientMessage, ServerMessage>,
  listener: SessionListener,
  clock: () => number,
  options: { weapon?: string; character?: string } = {},
): GameSession {
  let level: Level | undefined;
  /** The level with the solid objects in its boxes. */
  let solid: ObjectLevel | undefined;
  let moving: Prediction | undefined;
  let turn = 0;
  let predicted: PlayerState | undefined;
  let previous = { x: 0, y: 0, z: 0 };
  let error = { x: 0, y: 0, z: 0 };
  let correction = 0;
  let sequence = 0;
  let pending: PlayerInput[] = [];
  const snapshots: Snapshot[] = [];
  /** Server ticks minus local time in ticks. */
  let clockOffset: number | undefined;
  let ended = false;

  function end(reason: SessionEnd): void {
    if (ended) return;
    ended = true;
    listener.onEnd(reason);
  }

  function viewTick(now: number): number {
    const newest = snapshots.at(-1)?.tick ?? 0;
    const tick = now * TICK_RATE + (clockOffset ?? 0) - tuning.interpolationTicks;
    return clamp(tick, 0, newest);
  }

  /** The two snapshots around the time that shows now. */
  function past(now: number): Past | undefined {
    if (snapshots.length === 0) return undefined;
    const tick = viewTick(now);
    const afterIndex = Math.max(0, snapshots.findIndex((snapshot) => snapshot.tick >= tick));
    const after = snapshots[afterIndex]!;
    const before = snapshots[afterIndex - 1] ?? after;
    const part = after === before ? 1 : clamp((tick - before.tick) / (after.tick - before.tick), 0, 1);
    return { before, after, part };
  }

  /** The prediction of a shot beside the mission evidence: a shot at a living enemy fires. */
  const aimsAtEnemy: AimTest = (eye, direction) => {
    const newest = snapshots.at(-1);
    if (!newest || !level) return false;
    return aimsAtTarget(level, newest.others.filter((other) => other.alive && (other.bot || !newest.versus?.team)), eye, direction, getWeapon(newest.you.weapon).range);
  };

  /** The living players that are solid for the own player. `carry` moves them along with a moving thing. */
  function solidPlayers(carry?: (body: Body, snapshot: Snapshot) => void): { x: number; y: number; z: number; crouch: number }[] {
    const newest = snapshots.at(-1);
    return (newest?.others ?? []).flatMap(({ bot, alive, x, y, z, crouch }) => {
      if (bot || !alive) return [];
      const place = { x, y, z, crouch: crouch ?? 0 };
      carry?.(place, newest!);
      return [place];
    });
  }

  function receive(snapshot: Snapshot): void {
    const offset = snapshot.tick - clock() * TICK_RATE;
    if (clockOffset === undefined || Math.abs(offset - clockOffset) > tuning.clockResetTicks) clockOffset = offset;
    else clockOffset += (offset - clockOffset) * tuning.clockCorrection;
    snapshots.push(snapshot);
    if (snapshots.length > tuning.snapshotBufferSize) snapshots.shift();
    if (snapshot.objects) solid?.place(snapshot.objects);

    const before = predicted;
    const corrected: PlayerState = { ...snapshot.you };
    pending = pending.filter((input) => input.sequence > snapshot.acknowledged);
    if (level && solid) {
      const replay = moving?.replay(snapshot);
      const carry = replay && ((body: Body) => replay.carry(body));
      // The order of the server: the moving thing carries the player, then the input moves the player.
      for (const input of pending) {
        replay?.step(corrected);
        stepPlayer(corrected, input, replay?.level ?? solid.level, aimsAtEnemy, solidPlayers(carry));
      }
      replay?.end(corrected);
    }
    predicted = corrected;
    const jumped = before && {
      x: before.x - corrected.x,
      y: before.y - corrected.y,
      z: before.z - corrected.z,
    };
    correction = jumped ? Math.hypot(jumped.x, jumped.y, jumped.z) : 0;
    if (!jumped || correction > tuning.teleportMeters) {
      error = { x: 0, y: 0, z: 0 };
      previous = { x: corrected.x, y: corrected.y, z: corrected.z };
    } else {
      // Keep the picture at its place. `settle` then removes the error in small steps.
      error = { x: error.x + jumped.x, y: error.y + jumped.y, z: error.z + jumped.z };
      previous = { x: previous.x - jumped.x, y: previous.y - jumped.y, z: previous.z - jumped.z };
    }
    for (const event of snapshot.events) listener.onEvent(event);
  }

  transport.onMessage((message) => {
    if (message.type === "welcome") {
      level = getLevel(message.level);
      solid = objectLevel(level);
      moving = predict(solid.level);
    }
    else if (message.type === "refused") end(message.reason);
    else if (message.type === "snapshot") receive(message);
  });
  transport.onClose(() => end("lost"));
  const join: ClientMessage = { type: "join", version: PROTOCOL_VERSION };
  // The open mission page (or the debug launch flags `?weapon=` and `?character=`) asks for a weapon and a character.
  // Without them the server gives the defaults.
  transport.send({
    ...join,
    ...(options.weapon === undefined ? {} : { weapon: options.weapon }),
    ...(options.character === undefined ? {} : { character: options.character }),
  });

  return {
    player: () => predicted,
    level: () => level,
    step(actions, now) {
      if (!predicted || !level) return false;
      sequence += 1;
      const input: PlayerInput = { ...actions, sequence, viewTick: viewTick(now) };
      transport.send({ type: "input", input });
      pending.push(input);
      if (pending.length > tuning.maxPendingInputs) pending.shift();
      previous = { x: predicted.x, y: predicted.y, z: predicted.z };
      turn = moving?.step(predicted) ?? 0;
      return stepPlayer(predicted, input, moving?.level ?? solid?.level ?? level, aimsAtEnemy, solidPlayers(moving && ((body, snapshot) => moving!.carry(body, snapshot))));
    },
    viewPosition(fraction) {
      if (!predicted) return { x: 0, y: 0, z: 0 };
      return {
        x: previous.x + (predicted.x - previous.x) * fraction + error.x,
        y: previous.y + (predicted.y - previous.y) * fraction + error.y,
        z: previous.z + (predicted.z - previous.z) * fraction + error.z,
      };
    },
    settle(elapsedSeconds) {
      const keep = 0.5 ** (elapsedSeconds / tuning.errorHalfLifeSeconds);
      error = { x: error.x * keep, y: error.y * keep, z: error.z * keep };
    },
    others(now, fraction = 1) {
      const newest = snapshots.at(-1);
      const around = past(now);
      if (!newest || !around) return [];
      const { before, after, part } = around;
      return newest.others.map((latest) => {
        const a = before.others.find((player) => player.id === latest.id);
        const b = after.others.find((player) => player.id === latest.id);
        const blended = a && b ? blend(a, b, part) : latest;
        const shown = moving?.shownPlayer(blended, around, fraction) ?? blended;
        // Death shows at once. A new spawn shows when the delayed picture reaches it.
        return { ...shown, alive: shown.alive && latest.alive, health: latest.health };
      });
    },
    past,
    newest: () => snapshots.at(-1),
    prediction: () => moving,
    cleanup: () => snapshots.at(-1)?.cleanup,
    versus: () => snapshots.at(-1)?.versus,
    tick: () => snapshots.at(-1)?.tick,
    items(fraction = 1) {
      const newest = snapshots.at(-1);
      const items = newest?.items ?? [];
      if (!moving || !newest) return items;
      return items.map((item) => {
        const place = { x: item.position[0], y: item.position[1], z: item.position[2] };
        moving!.shownItem(place, newest, fraction);
        return { ...item, position: [place.x, place.y, place.z] as const };
      });
    },
    levelNow: () => moving?.level ?? solid?.level ?? level,
    objects: () => snapshots.at(-1)?.objects,
    turn: () => turn,
    lastCorrection: () => correction,
    close() {
      ended = true;
      transport.close();
    },
  };
}

