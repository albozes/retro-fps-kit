// Measures how dangerous one bot is: hits per second on a human at some distances, still and strafing.
// Run: node tools/bots/duel.ts
import { TICK_RATE, createSimulation } from "../../packages/sim/src/index.ts";
import characters from "@game/data/characters.json" with { type: "json" };
import type { GameEvent } from "../../packages/sim/src/index.ts";
import { flatLevel, makeInput } from "../../packages/sim/src/testHelpers.ts";

const SECONDS = 90;
console.log("distance  motion    shots/s  hits/s  hit share  seconds to the first kill (100 health)");
for (const distance of [6, 12, 20, 30]) {
  for (const strafe of [false, true]) {
    const simulation = createSimulation(flatLevel);
    simulation.addPlayer(1);
    simulation.addBot(100, { name: "SPAWN_ENEMY_1", position: [0, 0, 5 - distance], yaw: Math.PI, character: Object.entries(characters).find(([, one]) => (one as { faction?: string }).faction === "villain")![0] });
    let shots = 0;
    let hits = 0;
    let firstKill: number | undefined;
    for (let tick = 0; tick < SECONDS * TICK_RATE; tick += 1) {
      const side = strafe ? (Math.floor(tick / 50) % 2 === 0 ? 1 : -1) : 0;
      simulation.queueInput(1, makeInput({ moveRight: side }));
      for (const event of simulation.step() as GameEvent[]) {
        if (event.type === "shot" && event.player === 100) shots += 1;
        if (event.type === "hit" && event.victim === 1) {
          hits += 1;
          if (event.killed && firstKill === undefined) firstKill = tick / TICK_RATE;
        }
      }
    }
    console.log(
      `${String(distance).padStart(5)} m  ${(strafe ? "strafe" : "still").padEnd(8)}  ${(shots / SECONDS).toFixed(2).padStart(6)}  ${(hits / SECONDS).toFixed(2).padStart(6)}  ${((hits / Math.max(1, shots)) * 100).toFixed(0).padStart(6)} %  ${firstKill?.toFixed(1) ?? "-"}`,
    );
  }
}
