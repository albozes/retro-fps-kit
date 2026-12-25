// Measures the arms of the calm two-hand hold and of the cast hold poses in Node, without a browser.
//
// Run: node tools/grip/calmArms.ts [character:weapon ...]
//   Default: each base character that carries a two-hand weapon.
//   Prints, for each figure and hold: the deepest arm part inside the torso (cm, the pose check of the cast page),
//   the wrist excess of both hands (degrees past the limits) and the hand distance to its target (mm).
//
// The pose: the first frame of `idle`, aim pitch 0, then the hold with the chest-frame pitch of the calm hold
// (animation.json calm.twoHandPitchDegrees) or of a cast pose (`low` in cast.json), as CharacterView.calmPose does.
import { Quaternion, Vector3 } from "three";
import tuning from "../../packages/client/src/data/animation.json" with { type: "json" };
import cast from "@game/data/view/cast.json" with { type: "json" };
import { checkFigure } from "../../packages/client/src/view/poseProbe.ts";
import { holdData, holdErrors } from "../../packages/client/src/view/twoHandHold.ts";
import type { HoldData } from "../../packages/client/src/view/twoHandHold.ts";
import { getWeapon } from "@kit/sim";
import { armed } from "./armed.ts";
import { ThirdPersonCheck } from "./thirdPerson.ts";

const DEG = Math.PI / 180;
const DEFAULT_LEFT = new Quaternion(...(tuning.gun.grips.l.rotation as [number, number, number, number])).normalize();
const FIGURES = armed().filter(({ weapon }) => getWeapon(weapon).hands === 2).map(({ character, weapon }) => `${character}:${weapon}`);
/** Arm parts against the torso and the head: the faults of the cast page. */
const ARM_FAULT = /^(forearm|hand)_[lr] in (torso|head)$|^(torso|head) in (forearm|hand)_[lr]$|^weapon in (forearm|upperarm)_[lr]$/;

interface Low {
  pitchDegrees: number;
  turnDegrees?: number[];
}
const holds: { name: string; low: Low }[] = [
  { name: "aim", low: { pitchDegrees: 0 } },
  { name: "calm", low: { pitchDegrees: tuning.calm.twoHandPitchDegrees } },
  ...(cast.poses as { name: string; low?: Low }[]).filter((pose) => pose.low).map((pose) => ({ name: pose.name, low: pose.low! })),
];

function withTurn(data: HoldData, add: readonly number[] | undefined): HoldData {
  if (!add) return data;
  const base = data.turnDegrees ?? [];
  return { ...data, turnDegrees: [0, 1, 2].map((i) => (base[i] ?? 0) + (add[i] ?? 0)) };
}

const figures = process.argv.slice(2).length ? process.argv.slice(2) : FIGURES;
const rows: string[] = ["| Figure | Hold | Arm in body (cm) | Wrist r | Wrist l | Weapon moved forward (mm) | Elbow r below shoulder, out (cm) |", "|---|---|---|---|---|---|---|"];
let worst = 0;
for (const figure of figures) {
  const [character, weapon] = figure.split(":") as [string, string];
  const check = await ThirdPersonCheck.load(weapon, character);
  const data = holdData(weapon);
  if (!data) throw new Error(`${weapon} has no third-person hold in look.json.`);
  for (const { name, low } of holds) {
    const pitch = low.pitchDegrees * DEG;
    // As CharacterView.castData: a pose with its own angles drops the calm shift.
    const hold = withTurn(name === "calm" || name === "aim" ? data : { ...data, calmShift: undefined }, low.turnDegrees);
    check.pose(hold, 0, pitch, name !== "aim");
    const errors = holdErrors(check.rig, pitch, hold, check.gripModel, DEFAULT_LEFT);
    const report = checkFigure(figure, check.rig.root);
    const faults = report.penetrations.filter((p) => ARM_FAULT.test(p.pair) && p.maxDepth > 0.005).sort((a, b) => b.maxDepth - a.maxDepth);
    const text = faults.length ? faults.slice(0, 3).map((p) => `${p.pair} ${(p.maxDepth * 100).toFixed(1)}`).join("<br>") : "-";
    worst = Math.max(worst, ...faults.map((p) => p.maxDepth));
    // The right elbow in the space of the root: how far below the shoulder (y) and out to the side (|x|).
    const root = check.rig.root;
    const shoulder = root.worldToLocal(check.rig.right.upper.getWorldPosition(new Vector3()));
    const elbow = root.worldToLocal(check.rig.right.lower.getWorldPosition(new Vector3()));
    const drop = `${((shoulder.y - elbow.y) * 100).toFixed(0)}, ${((Math.abs(elbow.x) - Math.abs(shoulder.x)) * 100).toFixed(0)}`;
    rows.push(`| ${figure} | ${name} | ${text} | ${errors.rightWrist.toFixed(0)} | ${errors.leftWrist.toFixed(0)} | ${(errors.right * 1000).toFixed(0)} | ${drop} |`);
  }
}
console.log(rows.join("\n"));
console.log(`\nDeepest arm fault: ${(worst * 100).toFixed(1)} cm`);
