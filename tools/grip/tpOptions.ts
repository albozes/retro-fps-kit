// Third-person hold options for a two-hand weapon: one hold for each style (hip, chest, shoulder).
//
// Run: node tools/grip/tpOptions.ts <weapon>
//   Writes review/grip/out/<weapon>-tp-options.json. tools/grip/tp_shots.ts shows each option in the flash lab
//   (debug launch flag tpHold) and saves review sheets in review/grip-options/.
//   To use an option: node tools/grip/tpOptions.ts <weapon> --apply <name>
//
// For each style:
// 1. A grid of weapon places in the chest frame (socket x, y, z) and weapon turns. Cost: reach, wrists, straight
//    arms, a shoulder that the IK pulls forward (the "long arms"). The best 300 also at the aim pitches -0.5 and 0.5.
// 2. The best places: the body (all but the hands) must not cut into the weapon, the torso keeps 1 cm.
// 3. The left hand on the best place: the left-hand search of solve.ts, with this arm model and hand scale 1.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { Vector3 } from "three";
import tuning from "../../packages/client/src/data/animation.json" with { type: "json" };
import { stanceData } from "../../packages/client/src/view/stance.ts";
import type { HoldData } from "../../packages/client/src/view/twoHandHold.ts";
import { ThirdPersonCheck } from "./thirdPerson.ts";
import type { HoldResult } from "./thirdPerson.ts";
import { rightFingers, solveLeft } from "./solve.ts";
import { gameFolder, projectFolder } from "../build/gameFolder.ts";

const LOOK = `${gameFolder}/data/view/look.json`;
const PITCHES = [-0.5, 0, 0.5];
const DEFAULT_LEFT = tuning.gun.grips.l.rotation as number[];

/** The region of the right grip (socket) in the chest frame (x right, y up, -z forward), in meters. */
interface Style {
  name: string;
  x: number[];
  y: number[];
  z: number[];
}
const STYLES: Style[] = [
  // At the hip: the elbow bent, the upper arm down beside the body.
  { name: "hip", x: [0.1, 0.15, 0.2, 0.25], y: [-0.3, -0.25, -0.2, -0.15, -0.1], z: [-0.4, -0.35, -0.3, -0.25, -0.2] },
  // Close to the chest, pointed forward (low ready).
  { name: "chest", x: [0, 0.05, 0.1, 0.15, 0.2], y: [-0.1, -0.05, 0, 0.05], z: [-0.4, -0.35, -0.3, -0.25, -0.2] },
  // At eye height, aimed.
  { name: "shoulder", x: [0, 0.05, 0.1, 0.15], y: [0.1, 0.15, 0.2, 0.25], z: [-0.55, -0.5, -0.45, -0.4, -0.35] },
];
const UP = [-20, -10, 0, 10];
const LEFT = [0, 10, 20, 30];
const ROLL = [0, 20, 40];

export interface TpOption {
  name: string;
  hold: HoldData;
  metrics: Record<string, number>;
}

/** The cost of the arms of one pose. */
function armCost(r: HoldResult, leftWeight = 1): number {
  return (
    (r.right + r.left) * 1000 +
    r.rightWrist * 2 +
    r.leftWrist * 2 * leftWeight +
    Math.max(0, r.rightStretch - 0.92) * 500 +
    Math.max(0, r.leftStretch - 0.92) * 500 +
    Math.max(0, r.rightShrug - 5) * 2 +
    Math.max(0, r.leftShrug - 5) * 2
  );
}

function bodyCost(cut: number, torsoGap: number): number {
  return Math.max(0, cut - 0.5) * 20 + Math.max(0, 10 - torsoGap) * 2;
}

const round = (v: number) => Math.round(v * 1000) / 1000;

/**
 * The weapon should point along the aim: other players read where a character aims. A little tilt, turn and cant is
 * free.
 */
function directionCost(up: number, left: number, roll: number): number {
  return Math.max(0, Math.abs(up) - 5) * 1 + Math.max(0, Math.abs(left) - 10) * 0.5 + Math.max(0, Math.abs(roll) - 20) * 0.3;
}

/** The weapon in the hand: the first-person grip of the weapon (look.json), so both views hold it the same way. */
type Grip = Pick<HoldData, "gripShift" | "gripPitchDegrees" | "fingers">;

async function solveStyle(check: ThirdPersonCheck, weapon: string, grip: Grip, style: Style, log: (text: string) => void): Promise<TpOption> {
  const started = Date.now();
  const ranked: { hold: HoldData; cost: number }[] = [];
  for (const x of style.x) for (const y of style.y) for (const z of style.z) for (const up of UP) for (const left of LEFT) for (const roll of ROLL) {
    const hold: HoldData = { ...grip, socket: [x, y, z], turnDegrees: [up, left, roll] };
    // The left wrist counts little here: the left-hand search turns the hand later.
    const cost = armCost(check.measure(hold, 0), 0.2) + directionCost(up, left, roll);
    ranked.push({ hold, cost });
  }
  ranked.sort((a, b) => a.cost - b.cost);
  // The aim pitches for the best places only.
  const aimed = ranked.slice(0, 300).map((item) => ({
    ...item,
    cost: item.cost + PITCHES.filter((pitch) => pitch !== 0).reduce((sum, pitch) => sum + armCost(check.measure(item.hold, pitch), 0.2), 0) / 2,
  }));
  aimed.sort((a, b) => a.cost - b.cost);
  const finalists = aimed.slice(0, 150).map((item) => {
    check.measure(item.hold, 0);
    const { cut, torsoGap } = check.bodyClearance();
    return { ...item, cost: item.cost + bodyCost(cut, torsoGap) };
  });
  finalists.sort((a, b) => a.cost - b.cost);
  const best = finalists[0]!;
  log(`${style.name}: place ${JSON.stringify(best.hold)}, cost ${best.cost.toFixed(1)}, ${((Date.now() - started) / 1000).toFixed(0)} s. Left hand...`);
  check.base = best.hold;
  check.pitch = 0;
  const start = leftStart(weapon, check.gripModel);
  const left = (await solveLeft(weapon, [...(grip.gripShift ?? [0, 0, 0])], grip.gripPitchDegrees ?? 0, start, 1, () => {}, { armModel: check, handScale: 1 }))[0];
  const hold: HoldData = left ? { ...best.hold, leftHand: left.leftHand, fingers: [...(best.hold.fingers ?? []), ...left.fingers] } : best.hold;
  const metrics: Record<string, number> = {};
  for (const pitch of PITCHES) {
    const r = check.measure(hold, pitch);
    for (const [key, value] of Object.entries(r)) metrics[`${key}@${pitch}`] = round(value);
  }
  check.measure(hold, 0);
  const { cut, torsoGap } = check.bodyClearance();
  metrics.bodyCut = round(cut);
  metrics.torsoGap = round(torsoGap);
  for (const [key, value] of Object.entries(left?.metrics ?? {})) metrics[`l.${key}`] = round(value);
  return { name: style.name, hold, metrics };
}

/**
 * The start of the left-hand search: the first-person left hand (look.json `firstPerson.stances`). Third person uses
 * the same grip, so the values mean the same. Without it: the grip_l point with the default turn of third person.
 */
function leftStart(weapon: string, gripModel: Vector3): { position: number[]; rotation: number[] } {
  const fp = stanceData(weapon);
  if (!fp?.leftHand) return { position: [gripModel.x, -gripModel.z, gripModel.y], rotation: [...DEFAULT_LEFT] };
  return { position: [...fp.leftHand.position], rotation: [...fp.leftHand.rotation] };
}

/** Writes a hold into look.json, `thirdPerson.holds.<weapon>`. */
/** The thirdPerson block of look.json, short: one line for each value of a hold and for each finger turn. */
function thirdPersonText(thirdPerson: { holds: Record<string, HoldData> } & Record<string, unknown>): string {
  const line = (value: unknown) => JSON.stringify(value).replace(/,(?=["{\[-\d])/g, ", ").replace(/":/g, '": ');
  const hold = (data: HoldData) =>
    Object.entries(data)
      .map(([name, value]) =>
        name === "fingers"
          ? `        "fingers": [\n${(value as unknown[]).map((turn) => `          ${line(turn)}`).join(",\n")}\n        ]`
          : `        "${name}": ${line(value)}`,
      )
      .join(",\n");
  const holds = Object.entries(thirdPerson.holds).map(([weapon, data]) => `      "${weapon}": {\n${hold(data)}\n      }`);
  const rest = Object.entries(thirdPerson).filter(([name]) => name !== "holds").map(([name, value]) => `    "${name}": ${line(value)}`);
  return `{\n${[...rest, `    "holds": {\n${holds.join(",\n")}\n    }`].join(",\n")}\n  }`;
}

export function writeHold(weapon: string, hold: HoldData): void {
  const look = JSON.parse(readFileSync(LOOK, "utf8"));
  look.thirdPerson ??= {};
  look.thirdPerson.holds ??= {};
  look.thirdPerson.holds[weapon] = hold;
  const text = readFileSync(LOOK, "utf8");
  // Keep the format of the rest of the file: change only the thirdPerson block (or add it at the end).
  const key = '"thirdPerson": ';
  const block = `${key}${thirdPersonText(look.thirdPerson)}`;
  let next: string;
  const start = text.indexOf(key);
  if (start < 0) {
    const end = text.lastIndexOf("}");
    next = `${text.slice(0, end).trimEnd()},\n  ${block}\n}\n`;
  } else {
    let depth = 0;
    let i = text.indexOf("{", start);
    for (; i < text.length; i += 1) {
      if (text[i] === "{") depth += 1;
      if (text[i] === "}") depth -= 1;
      if (depth === 0) break;
    }
    next = text.slice(0, start) + block + text.slice(i + 1);
  }
  JSON.parse(next);
  writeFileSync(`${LOOK}.tmp`, next);
  // Atomic: a rename over the target.
  renameSync(`${LOOK}.tmp`, LOOK);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [weapon, ...flags] = process.argv.slice(2);
  if (!weapon) throw new Error("Usage: node tools/grip/tpOptions.ts <weapon> [--style hip,chest,shoulder] [--apply <name>]");
  const option = (name: string) => (flags.includes(name) ? flags[flags.indexOf(name) + 1] : undefined);
  const out = `${projectFolder}/review/grip/out/${weapon}-tp-options.json`;
  const apply = option("--apply");
  if (apply) {
    const options = JSON.parse(readFileSync(out, "utf8")) as TpOption[];
    const chosen = options.find((item) => item.name === apply);
    if (!chosen) throw new Error(`No option "${apply}" in ${out}. Options: ${options.map((item) => item.name).join(", ")}.`);
    writeHold(weapon, chosen.hold);
    console.log(`Wrote the third-person hold "${apply}" into look.json, thirdPerson.holds.${weapon}.`);
  } else {
    const names = option("--style")?.split(",");
    const check = await ThirdPersonCheck.load(weapon);
    const fp = stanceData(weapon);
    const grip: Grip = { gripShift: fp?.gripShift ?? [0, 0, 0], gripPitchDegrees: fp?.gripPitchDegrees ?? 0 };
    const fingers = await rightFingers(weapon, grip.gripShift!, grip.gripPitchDegrees!, 1);
    console.log(`Right fingers at hand scale 1: ${Object.entries(fingers.metrics).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(", ")}`);
    const gripped: HoldData = { socket: [0, 0, 0], ...grip, fingers: [...fingers.triggerFinger, ...fingers.fingers] };
    const started = Date.now();
    const options: TpOption[] = [];
    for (const style of STYLES.filter((item) => !names || names.includes(item.name))) {
      const result = await solveStyle(check, weapon, gripped, style, console.log);
      options.push(result);
      const m = result.metrics;
      console.log(
        `${result.name}: wrists r ${m["rightWrist@0"]} l ${m["leftWrist@0"]}, reach r ${m["right@0"]} l ${m["left@0"]}, stretch r ${m["rightStretch@0"]} l ${m["leftStretch@0"]}, shrug l ${m["leftShrug@0"]}, body cut ${m.bodyCut} mm, torso gap ${m.torsoGap} mm`,
      );
    }
    mkdirSync(`${projectFolder}/review/grip/out`, { recursive: true });
    // Merge by name: a run with --style keeps the other styles of an earlier run (several runs can go at once).
    const earlier: TpOption[] = existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) : [];
    const merged = STYLES.map((style) => options.find((item) => item.name === style.name) ?? earlier.find((item) => item.name === style.name)).filter(
      (item): item is TpOption => item !== undefined,
    );
    writeFileSync(`${out}.${process.pid}.tmp`, `${JSON.stringify(merged, null, 1)}\n`);
    renameSync(`${out}.${process.pid}.tmp`, out);
    console.log(`${((Date.now() - started) / 1000).toFixed(0)} s. Wrote ${options.length} options to review/grip/out/${weapon}-tp-options.json.`);
  }
}
