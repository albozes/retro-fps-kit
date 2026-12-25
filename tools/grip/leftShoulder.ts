// The place of the left shoulder for a finished hold: tries `leftShoulderShift` (camera space, meters) and lists the
// places where the left forearm keeps the largest distance to the gun, with the wrist in its limits and the elbow out
// of the picture. Use it when the forearm crosses the gun (tools/grip/README.md, rule 1).
//
// Run: node tools/grip/leftShoulder.ts <weapon>
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { ArmCheck, viewCost } from "./arm.ts";
import { gameFolder } from "../build/gameFolder.ts";

const weapon = process.argv[2];
if (!weapon) throw new Error("Usage: node tools/grip/leftShoulder.ts <weapon>");
const stance = JSON.parse(readFileSync(resolve(gameFolder, "data/view/look.json"), "utf8")).firstPerson.stances[weapon];
const arm = await ArmCheck.load(weapon);
const found: { shift: number[]; wrist: number; clear: number; exit: number; view: number; reach: number }[] = [];
for (let x = -0.6; x <= 0.01; x += 0.1) for (let y = -0.3; y <= 0.11; y += 0.1) for (let z = -0.3; z <= 0.21; z += 0.1) {
  const shift = [x, y, z].map((v) => Math.round(v * 100) / 100);
  const result = arm.check({ ...stance, leftShoulderShift: shift, leftWristLimits: stance.leftWristLimits ?? { flexion: 60, extension: 60, radial: 20, ulnar: 30 } });
  const clear = Math.min(...[arm.leftForearmClearance()].flat());
  found.push({ shift, wrist: result.leftWrist, clear, exit: arm.leftForearmExit() ?? Number.NaN, view: viewCost(result), reach: result.leftReach });
}
const cost = (f: (typeof found)[number]) => Math.max(0, f.wrist - 1) * 5 + f.view + f.reach * 1000 - Math.min(f.clear, 0.12) * 300;
found.sort((a, b) => cost(a) - cost(b));
for (const f of found.slice(0, 10)) console.log(JSON.stringify({ ...f, wrist: Math.round(f.wrist * 10) / 10, view: Math.round(f.view * 10) / 10 }));
