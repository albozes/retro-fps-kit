// Grip options to choose from: whole first-person holds of one weapon, each from another weight between "hand high on
// the grip" and "index on the trigger". For each option:
// 1. The right hand on the weapon, without the arm (only hand and weapon).
// 2. The body pose (turn and shift) that keeps both wrists inside their limits and the arms out of the view.
// 3. The right hand again, with the arm cost for that body pose.
// 4. The left hand for that hold and body pose.
//
// Run: node tools/grip/options.ts <weapon>
//   Writes review/grip/out/<weapon>-options.json. The debug launch flag fpStance shows an
//   option in the game without a change of a file.
//   To use an option: node tools/grip/options.ts <weapon> --apply <name>
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { solveLeft, solveRight, WEIGHTS, writeStance } from "./solve.ts";
import { ArmCheck, searchBody } from "./arm.ts";
import type { Candidate, LeftCandidate } from "./solve.ts";
import { gameFolder, projectFolder } from "../build/gameFolder.ts";


/** web: the cost of each mm between the hand web and the top of the back strap. Higher: the hand sits higher. */
const FAMILIES = [
  { name: "high", web: 3 },
  { name: "middle", web: 1 },
  { name: "trigger", web: 0.3 },
];

export interface GripOption {
  name: string;
  metrics: Record<string, number>;
  right: Candidate;
  body: { bodyTurnDegrees?: number; bodyShift?: readonly number[] };
  left?: LeftCandidate;
  /** The look.json stance values of this option. */
  stance: Record<string, unknown>;
}

const [weapon, ...flags] = process.argv.slice(2);
if (!weapon) throw new Error("Usage: node tools/grip/options.ts <weapon> [--apply <name>]");
const out = `${projectFolder}/review/grip/out/${weapon}-options.json`;
const apply = flags.includes("--apply") ? flags[flags.indexOf("--apply") + 1] : undefined;

if (apply) {
  const options = JSON.parse(readFileSync(out, "utf8")) as GripOption[];
  const option = options.find((item) => item.name === apply);
  if (!option) throw new Error(`No option "${apply}" in ${out}. Options: ${options.map((item) => item.name).join(", ")}.`);
  writeStance(weapon, "r", option.right, option.body);
  if (option.left) writeStance(weapon, "l", option.left);
  console.log(`Wrote option "${apply}" into look.json, firstPerson.stances.${weapon}.`);
} else {
  const look = JSON.parse(readFileSync(`${gameFolder}/data/view/look.json`, "utf8"));
  const weapons = JSON.parse(readFileSync(`${gameFolder}/data/weapons.json`, "utf8")).weapons;
  const start = look.firstPerson.stances[weapon]?.leftHand ?? { position: [0, 0.25, 0], rotation: [0, 0, 0, 1] };
  const options: GripOption[] = [];
  const quiet = () => {};
  const arm = await ArmCheck.load(weapon);
  const current = look.firstPerson.stances[weapon] ?? {};
  for (const family of FAMILIES) {
    WEIGHTS.web = family.web;
    const free = (await solveRight(weapon, 1, quiet, { arm: false }))[0]!;
    const { body } = searchBody(arm, { gripShift: free.gripShift, gripPitchDegrees: free.gripPitchDegrees }, current);
    const right = (await solveRight(weapon, 1, quiet, { body }))[0]!;
    const same = (item: GripOption) =>
      JSON.stringify([item.right.gripShift, item.right.gripPitchDegrees, item.body]) === JSON.stringify([right.gripShift, right.gripPitchDegrees, body]);
    if (options.some(same)) continue;
    const left = weapons[weapon]?.hands === 2 ? (await solveLeft(weapon, right.gripShift, right.gripPitchDegrees, start, 1, quiet, { body }))[0] : undefined;
    const metrics: Record<string, number> = { bodyTurn: body.bodyTurnDegrees ?? 0 };
    for (const [key, value] of Object.entries(right.metrics)) metrics[`r.${key}`] = Math.round(value * 10) / 10;
    for (const [key, value] of Object.entries(left?.metrics ?? {})) metrics[`l.${key}`] = Math.round(value * 10) / 10;
    const stance: Record<string, unknown> = {
      ...body,
      gripShift: right.gripShift,
      gripPitchDegrees: right.gripPitchDegrees,
      triggerFinger: right.triggerFinger,
      fingers: [...right.fingers, ...(left?.fingers ?? [])],
    };
    if (left) stance.leftHand = left.leftHand;
    options.push({ name: family.name, metrics, right, body, left, stance });
    console.log(`${family.name}: ${Object.entries(metrics).map(([k, v]) => `${k} ${v}`).join(", ")}`);
  }
  mkdirSync(`${projectFolder}/review/grip/out`, { recursive: true });
  writeFileSync(out, `${JSON.stringify(options, null, 1)}\n`);
  console.log(`Wrote ${options.length} options to review/grip/out/${weapon}-options.json.`);
}
