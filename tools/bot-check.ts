/**
 * Measures how the practice target (tools/bot.ts) moves: joins the match as a still player
 * and reads the target for some seconds. Use: start the game and the bot, then
 * `node tools/bot-check.ts [--port <game port>] [--seconds 8]`.
 * It prints the share of moving time with the view in the walk direction (within 30 degrees).
 */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { PROTOCOL_VERSION, wrapAngle } from "@kit/sim";
import type { ServerMessage } from "@kit/sim";
import { WebSocket } from "ws";
import ports from "./ports.json" with { type: "json" };
import { projectFolder } from "./build/gameFolder.ts";
import { tlsPaths } from "./tls.ts";

const { values } = parseArgs({
  options: {
    port: { type: "string", default: String(ports.game) },
    seconds: { type: "string", default: "8" },
  },
});
const ca = readFileSync(tlsPaths(projectFolder).rootCa);
const socket = new WebSocket(`wss://localhost:${values.port}/ws`, { ca });
let moving = 0;
let facing = 0;
let still = 0;
let largest = 0;

socket.on("open", () => socket.send(JSON.stringify({ type: "join", version: PROTOCOL_VERSION })));
socket.on("error", (error) => {
  console.error(`No game on port ${values.port}: ${error.message}`);
  process.exit(1);
});
socket.on("message", (data) => {
  const message = JSON.parse(data.toString()) as ServerMessage;
  if (message.type !== "snapshot") return;
  const bot = message.others[0];
  if (!bot) return;
  const speed = Math.hypot(bot.vx, bot.vz);
  if (speed < 0.5) {
    still += 1;
    return;
  }
  moving += 1;
  const off = Math.abs(wrapAngle(Math.atan2(-bot.vx, -bot.vz) - bot.yaw));
  largest = Math.max(largest, off);
  if (off < Math.PI / 6) facing += 1;
});
setTimeout(() => {
  if (moving === 0) {
    console.error("The target did not move. Is the bot running?");
    process.exit(1);
  }
  console.log(
    `snapshots moving ${moving}, still ${still}; view in walk direction ${((100 * facing) / moving).toFixed(0)} %; largest angle ${((largest * 180) / Math.PI).toFixed(0)} degrees`,
  );
  process.exit(0);
}, Number(values.seconds) * 1000);
