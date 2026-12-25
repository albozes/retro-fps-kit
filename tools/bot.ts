import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  PROTOCOL_VERSION,
  TICK_SECONDS,
  approach,
  characterIds,
  hasCharacter,
  createFixedClock,
  getCharacter,
  secondsToTicks,
  wrapAngle,
} from "@kit/sim";
import type { PlayerInput, ServerMessage } from "@kit/sim";
import { WebSocket } from "ws";
import settings from "./bot.json" with { type: "json" };
import ports from "./ports.json" with { type: "json" };
import { projectFolder } from "./build/gameFolder.ts";
import { tlsPaths } from "./tls.ts";

/** A moving practice target for the feel test. It does not shoot. Milestone M3 brings the real enemies. */
const { values } = parseArgs({
  options: {
    /** Part of the full player speed, from 0 (stands still) to 1. */
    speed: { type: "string", default: String(settings.speed) },
    port: { type: "string", default: String(ports.game) },
    /** The character id of the target (see game/data/characters.json). Default: a random villain. */
    character: { type: "string" },
  },
});
const speed = Number(values.speed);
// The player is the hero. Practice targets are villains.
const villains = characterIds("villain");
const character = values.character ?? villains[Math.floor(Math.random() * villains.length)];
if (character === undefined) {
  console.error("No villain is in game/data/characters.json.");
  process.exit(1);
}
if (!hasCharacter(character)) {
  console.error(`The character "${character}" does not exist. The ids are in game/data/characters.json.`);
  process.exit(1);
}
if (!(speed >= 0 && speed <= 1)) {
  console.error("The speed must be a number from 0 to 1.");
  process.exit(1);
}

const ca = readFileSync(tlsPaths(projectFolder).rootCa);
const socket = new WebSocket(`wss://localhost:${values.port}/ws`, { ca });
const clock = createFixedClock();
let snapshot: Extract<ServerMessage, { type: "snapshot" }> | undefined;
let sequence = 0;
let direction = 1;
let walking = false;
let jumps = false;
let phaseStart = 0;
let phaseEnd = 0;
let yaw: number | undefined;
let facing = 0;
let last = performance.now();

/** Gives a random number of ticks for a range in seconds. */
function randomTicks([min, max]: number[]): number {
  return secondsToTicks(min! + Math.random() * (max! - min!));
}

function startPhase(walk: boolean): void {
  walking = walk;
  if (walk) direction = -direction;
  jumps = walk && Math.random() < settings.jumpChance;
  phaseStart = sequence;
  phaseEnd = sequence + randomTicks(walk ? settings.walkSeconds : settings.standSeconds);
}

/** Turns the view toward a direction, at most by the turn speed of one tick. */
function turnToward(current: number, wanted: number): number {
  return wrapAngle(current + approach(0, wrapAngle(wanted - current), settings.turnRadiansPerSecond * TICK_SECONDS));
}

/**
 * Walks to one side, stands still, then walks to the other side.
 * It looks where it walks, like a person, and looks at the opponent when it stands.
 */
function nextInput(): PlayerInput | undefined {
  if (!snapshot) return undefined;
  const { you, others, tick } = snapshot;
  const age = sequence - phaseStart;
  const wanted = getCharacter(you.character).moveSpeed * speed;
  // A bot that still turns is not blocked.
  const blocked = walking && age > 30 && facing > 0.9 && Math.hypot(you.vx, you.vz) < wanted * 0.5;
  if (sequence >= phaseEnd) startPhase(!walking);
  else if (blocked) startPhase(true);

  const target = others.find((other) => other.alive);
  // Without an opponent, the target looks at the center of the room.
  const [x, z] = [(target?.x ?? 0) - you.x, (target?.z ?? 0) - you.z];
  const distance = Math.hypot(x, z);
  const toTarget = Math.atan2(-x, -z);
  const closer = distance > settings.farMeters ? 1 : distance < settings.nearMeters ? -1 : 0;
  // The walk crosses the view of the opponent (to the left or right of it) and keeps a distance.
  const side = toTarget + (direction * Math.PI) / 2;
  const walkYaw = Math.atan2(Math.sin(side) + closer * Math.sin(toTarget), Math.cos(side) + closer * Math.cos(toTarget));
  yaw = turnToward(yaw ?? you.yaw, walking ? walkYaw : toTarget);
  // The bot walks only when it looks about where it wants to go.
  facing = Math.cos(wrapAngle(walkYaw - yaw));
  sequence += 1;
  return {
    sequence,
    moveRight: 0,
    moveForward: walking ? speed * Math.max(0, facing) : 0,
    yaw,
    pitch: 0,
    jump: jumps && age > 20 && age < 24,
    fire: false,
    reload: false,
    run: false,
    crouch: false,
    viewTick: tick,
  };
}

socket.on("open", () => {
  socket.send(JSON.stringify({ type: "join", version: PROTOCOL_VERSION, character }));
  console.log(`The practice target is the character "${character}".`);
  console.log("The practice target is in the match. Press Ctrl+C to remove it.");
  console.log("It is in the match on the game server. Open the game with ?net=server to see it.");
});
socket.on("message", (data) => {
  const message = JSON.parse(data.toString()) as ServerMessage;
  if (message.type === "snapshot") snapshot = message;
  if (message.type === "refused") console.error(`The server refused the target: ${message.reason}`);
});
socket.on("error", (error) => console.error(`Start the game first with "npm run dev". ${error.message}`));
socket.on("close", () => process.exit(1));
setInterval(() => {
  const now = performance.now();
  for (let due = clock.advance((now - last) / 1000); due > 0; due -= 1) {
    const input = nextInput();
    if (input) socket.send(JSON.stringify({ type: "input", input }));
  }
  last = now;
}, (TICK_SECONDS * 1000) / 4);
