// The left hand from several starts, for a palm that hangs below the gun after options.ts. The search of solve.ts moves
// only a few centimeters from its start, so a start away from the surface never reaches it.
//
// Run: node tools/grip/leftStarts.ts <weapon> <x,y,z> [<x,y,z> ...] [--write]
//   x,y,z: the wrist in socket space (x right, y forward, z up). The other values come from the stance in look.json.
//   --write puts the best candidate of all starts into look.json.
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { solveLeft, writeStance } from "./solve.ts";
import type { LeftCandidate } from "./solve.ts";
import { gameFolder } from "../build/gameFolder.ts";

const [weapon, ...rest] = process.argv.slice(2);
const starts = rest.filter((item) => !item.startsWith("--")).map((item) => item.split(",").map(Number));
if (!weapon || starts.length === 0) throw new Error("Usage: node tools/grip/leftStarts.ts <weapon> <x,y,z> [<x,y,z> ...] [--write]");
const look = JSON.parse(readFileSync(resolve(gameFolder, "data/view/look.json"), "utf8"));
const stance = look.firstPerson.stances[weapon];
let best: LeftCandidate | undefined;
for (const position of starts) {
  const [found] = await solveLeft(weapon, stance.gripShift, stance.gripPitchDegrees, { position, rotation: stance.leftHand.rotation }, 1, () => {});
  if (!found) {
    console.log(`${position}: no placement without a cut`);
    continue;
  }
  const metrics = Object.entries(found.metrics).map(([key, value]) => `${key} ${value.toFixed(1)}`).join(", ");
  console.log(`${position}: score ${found.score.toFixed(1)} wrist [${found.leftHand.position}] ${metrics}`);
  if (!best || found.score < best.score) best = found;
}
if (best && rest.includes("--write")) {
  writeStance(weapon, "l", best);
  console.log(`Wrote the best one into look.json, firstPerson.stances.${weapon}.`);
}
