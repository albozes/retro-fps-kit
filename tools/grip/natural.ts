// Natural fingers: solves all fingers of a hand together for a hold that stays as it is.
//
// solve.ts closes each finger alone and scores only the contact. The result touches the weapon, but one finger can be
// straight beside a curled one. Here each finger has many poses, and the best row of poses wins (dynamic
// programming from finger to finger). The cost of a pose:
//   contact    the distance of each segment to the weapon, the tip most. A finger that cannot reach the weapon costs
//              at most `FAR` for each segment, so it follows its neighbors and does not stretch for the surface.
//              Only the inner side of a finger counts: else a fist with its nails on the wood is a perfect hold.
//   joints     a relaxed finger bends its end joint about 2/3 of its middle joint (the shared tendon).
//   relaxed    a finger is never quite straight: a middle joint under `RELAXED` degrees costs.
//   spread     fingers lie side by side: a sideways turn at the root costs.
//   neighbors  the curl grows a little from finger to finger toward the little finger. A jump costs.
//
// Run: node tools/grip/natural.ts [weapon ...]
//   Prints the bends before and after. Writes review/grip/out/<weapon>-options.json with the options "now" and
//   "natural".  --write puts "natural" into look.json.
//   --third: the hand of the third-person hold (`thirdPerson.holds`, hand scale 1), written at once. Name the weapons:
//   the approved holds of the other weapons stay as they are.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { Matrix4, Quaternion, Vector3 } from "three";
import look from "@game/data/view/look.json" with { type: "json" };
import { weaponToSocket } from "../../packages/client/src/view/weaponSocket.ts";
import { ArmCheck } from "./arm.ts";
import { FINGERS, Hands, LIMITS } from "./hand.ts";
import type { Finger, Side } from "./hand.ts";
import type { HoldData } from "../../packages/client/src/view/twoHandHold.ts";
import { writeHold } from "./tpOptions.ts";
import { Solver, weaponGrid, writeStance } from "./solve.ts";
import type { Candidate, LeftCandidate, Turn } from "./solve.ts";
import { gameFolder, projectFolder } from "../build/gameFolder.ts";
import { DEFAULT_CHARACTER, getCharacter } from "@kit/sim";


/** The end joint bends this part of the middle joint. */
export const TENDON = 2 / 3;
/** Degrees that the root and the middle joint curl more from one finger to the next, toward the little finger. */
export const GRADIENT = 4;
/** Degrees: the middle joint of a finger at rest. */
const RELAXED = 25;
/** Millimeters: a segment farther away than this costs no more. */
const FAR = 12;
/** Millimeters of cut without a cost (the game tests allow 1). */
const CUT = 0.5;
const COST = { segment: [0.15, 0.4, 1], cut: 12, joints: 0.06, relaxed: 0.08, spread: 0.25, root: 0.1, middle: 0.08, side: 0.3, padSpread: 0.2 };
const KEEP = 250;

export interface FingerPose {
  bends: [number, number, number];
  spread: number;
  cost: number;
}

const steps = (low: number, high: number, step: number) => Array.from({ length: Math.floor((high - low) / step) + 1 }, (_, i) => low + i * step);

/** The cost between two neighbor fingers, `b` one place nearer to the little finger. */
export function neighborCost(a: FingerPose, b: FingerPose): number {
  return (
    Math.abs(b.bends[0] - a.bends[0] - GRADIENT) * COST.root +
    Math.abs(b.bends[1] - a.bends[1] - GRADIENT) * COST.middle +
    Math.abs(b.spread - a.spread) * COST.side
  );
}

/** The row of poses, one for each finger, with the smallest sum of pose costs and neighbor costs. */
export function bestRow(options: readonly (readonly FingerPose[])[]): FingerPose[] {
  let sums = options[0]!.map((pose) => pose.cost);
  const from: number[][] = [];
  for (let f = 1; f < options.length; f += 1) {
    const back: number[] = [];
    sums = options[f]!.map((pose, i) => {
      let best = Infinity;
      options[f - 1]!.forEach((previous, j) => {
        const sum = sums[j]! + neighborCost(previous, pose);
        if (sum < best) [best, back[i]] = [sum, j];
      });
      return best + pose.cost;
    });
    from.push(back);
  }
  let at = sums.indexOf(Math.min(...sums));
  const row = [options.at(-1)![at]!];
  for (let f = options.length - 2; f >= 0; f -= 1) {
    at = from[f]![at]!;
    row.unshift(options[f]![at]!);
  }
  return row;
}

function setPose(solver: Solver, finger: Finger, pose: FingerPose): void {
  pose.bends.forEach((bend, i) => solver.hands.setBend(`${finger}_0${i + 1}_${solver.side}`, bend, i === 0 ? pose.spread : 0));
}

/** The vertices on the inner (palm) side of a finger segment: where the segment moves when it bends. */
function innerSide(solver: Solver, finger: Finger, joint: number): number[] {
  const name = `${finger}_0${joint}_${solver.side}`;
  const head = solver.hands.head(name);
  const along = solver.hands.head(joint < 3 ? `${finger}_0${joint + 1}_${solver.side}` : `${finger}_04_leaf_${solver.side}`).sub(head);
  const inner = solver.hands.bendAxis(name).cross(along).normalize();
  const point = new Vector3();
  return solver.hands.vertices(name).filter((v) => solver.hands.vertex(v, point).sub(head).dot(inner) > 0);
}

/** All poses of a finger with their contact, joint and spread cost: the `KEEP` best. */
function poses(solver: Solver, finger: Finger): FingerPose[] {
  const [root, middle, end] = LIMITS[finger];
  const thumb = finger === "thumb";
  const out: FingerPose[] = [];
  const inner = [1, 2, 3].map((joint) => innerSide(solver, finger, joint));
  const point = new Vector3();
  const innerGap = (i: number) => Math.min(...inner[i]!.map((v) => solver.grid.at(solver.inWeapon(solver.hands.vertex(v, point))))) * 1000;
  for (const spread of thumb ? steps(-30, 30, 10) : steps(-6, 6, 3)) for (const a of steps(root[0], root[1], 5)) for (const b of steps(middle[0], middle[1], 5)) {
    for (const part of [0.4, TENDON, 0.9]) {
      const pose: FingerPose = { bends: [a, b, Math.min(end[1], b * part)], spread, cost: 0 };
      setPose(solver, finger, pose);
      pose.cost = Math.abs(pose.bends[2] - b * TENDON) * COST.joints + Math.max(0, (thumb ? RELAXED / 2 : RELAXED) - b) * COST.relaxed + Math.abs(spread) * (thumb ? COST.spread / 4 : COST.spread);
      for (const [i, weight] of COST.segment.entries()) {
        const gap = solver.gap([`${finger}_0${i + 1}_${solver.side}`]) * 1000;
        if (gap < -CUT) pose.cost += (-gap - CUT) * COST.cut;
        pose.cost += Math.min(FAR, Math.max(0, (gap < FAR ? innerGap(i) : FAR) - 1)) * weight;
      }
      out.push(pose);
      if (b === 0) break;
    }
  }
  return out.sort((x, y) => x.cost - y.cost).slice(0, KEEP);
}

/** The index with its pad at the trigger, or as near as it comes, without a cut and with little spread. */
function triggerPose(solver: Solver): FingerPose {
  const target = new Vector3(...solver.target.trigger);
  let best: FingerPose = { bends: [0, 0, 0], spread: 0, cost: Infinity };
  for (const spread of steps(-15, 15, 5)) for (const a of steps(-10, 80, 5)) for (const b of steps(0, 100, 5)) {
    const pose: FingerPose = { bends: [a, b, Math.min(75, b * TENDON)], spread, cost: 0 };
    setPose(solver, "index", pose);
    const distance = solver.inWeapon(solver.pad()).distanceTo(target) * 1000;
    pose.cost = distance + Math.abs(spread) * COST.padSpread + Math.max(0, RELAXED - b) * COST.relaxed;
    if (pose.cost >= best.cost) continue;
    if (solver.gap([1, 2, 3].map((j) => `index_0${j}_${solver.side}`)) < 0) continue;
    best = pose;
  }
  return best;
}

/** Poses the hand of a solver. The placement of the hand must be set. Gives the pose of each finger. */
export function naturalHand(solver: Solver): Record<Finger, FingerPose> {
  const out = {} as Record<Finger, FingerPose>;
  const row: Finger[] = solver.side === "r" ? ["middle", "ring", "pinky"] : ["index", "middle", "ring", "pinky"];
  bestRow(row.map((finger) => poses(solver, finger))).forEach((pose, i) => {
    out[row[i]!] = pose;
    setPose(solver, row[i]!, pose);
  });
  if (solver.side === "r") {
    out.index = triggerPose(solver);
    setPose(solver, "index", out.index);
  }
  // The thumb closes last and keeps its room to the other fingers.
  solver.avoidFingers();
  out.thumb = poses(solver, "thumb")[0]!;
  setPose(solver, "thumb", out.thumb);
  return out;
}

interface Stance {
  gripShift?: number[];
  gripPitchDegrees?: number;
  leftHand?: { position: number[]; rotation: number[] };
  triggerFinger?: Turn[];
  fingers?: Turn[];
}

/** The natural fingers of one hand for the stance of a weapon. The hand and the arm stay where they are. */
export async function naturalFingers(weapon: string, side: Side, stance: Stance, handScale?: number): Promise<{ triggerFinger: Turn[]; fingers: Turn[]; poses: Record<Finger, FingerPose> }> {
  const target = JSON.parse(readFileSync(`${gameFolder}/tools/grip/weapons.json`, "utf8"))[weapon]?.[side === "r" ? "right" : "left"];
  if (!target) throw new Error(`game/tools/grip/weapons.json has no targets for the hand "${side}" of "${weapon}".`);
  const hands = await Hands.load(`${gameFolder}/assets/models/${getCharacter(DEFAULT_CHARACTER).model}.glb`, handScale);
  const grid = await weaponGrid(weapon, target.box);
  const solver = new Solver(hands, grid, { trigger: [0, 0, 0], web: [0, 0, 0], ...target }, side);
  const [shift, pitch] = [stance.gripShift ?? [0, 0, 0], stance.gripPitchDegrees ?? 0];
  solver.hold(shift, pitch);
  if (side === "l") {
    const { position, rotation } = stance.leftHand!;
    const turn = new Quaternion().setFromRotationMatrix(weaponToSocket(shift, pitch)).multiply(new Quaternion(...(rotation as [number, number, number, number])).normalize());
    hands.placeHand("l", solver.weaponFrame().multiply(new Matrix4().compose(new Vector3(position[0], position[2], -position[1]!), turn, new Vector3(1, 1, 1))));
  }
  const result = naturalHand(solver);
  return { ...solver.turns(), poses: result };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const write = args.includes("--write");
  const targets = JSON.parse(readFileSync(`${gameFolder}/tools/grip/weapons.json`, "utf8"));
  const names = args.filter((arg) => !arg.startsWith("--"));
  if (args.includes("--third")) {
    for (const weapon of names) {
      const hold = (look.thirdPerson.holds as unknown as Record<string, Stance>)[weapon];
      if (!hold?.leftHand) throw new Error(`look.json has no third-person hold with a left hand for "${weapon}".`);
      const [right, left] = [await naturalFingers(weapon, "r", hold, 1), await naturalFingers(weapon, "l", hold, 1)];
      writeHold(weapon, { ...hold, fingers: [...right.triggerFinger, ...right.fingers, ...left.fingers] } as unknown as HoldData);
      console.log(`${weapon} third person: ${FINGERS.map((f) => `${f} r ${right.poses[f].bends.map(Math.round).join("/")} l ${left.poses[f].bends.map(Math.round).join("/")}`).join(", ")}`);
    }
    process.exit();
  }
  for (const weapon of names.length ? names : Object.keys(targets).filter((key) => key !== "_")) {
    const now = (look.firstPerson.stances as unknown as Record<string, Stance>)[weapon] ?? {};
    const arm = await ArmCheck.load(weapon);
    const next: Stance = { ...now };
    const sides: Side[] = now.leftHand && targets[weapon].left ? ["r", "l"] : ["r"];
    for (const side of sides) {
      const solved = await naturalFingers(weapon, side, now);
      if (side === "r") next.triggerFinger = solved.triggerFinger;
      next.fingers = [...(next.fingers ?? []).filter((turn) => !turn.bone.endsWith(`_${side}`)), ...solved.fingers];
      const cut = (stance: Stance) => Math.max(0, ...Object.entries(arm.cuts(stance as never, side)).filter(([bone]) => !bone.startsWith("lowerarm")).map(([, value]) => value)).toFixed(1);
      console.log(`${weapon} ${side}: game cut ${cut(now)} -> ${cut(next)} mm. ${FINGERS.map((f) => `${f} ${solved.poses[f].bends.map(Math.round).join("/")} s${solved.poses[f].spread} c${solved.poses[f].cost.toFixed(1)}`).join(", ")}`);
      if (write) writeStance(weapon, side, (side === "r" ? { gripShift: [0, 0, 0], gripPitchDegrees: 0, ...now, triggerFinger: solved.triggerFinger, fingers: solved.fingers } : { leftHand: now.leftHand, fingers: solved.fingers }) as Candidate & LeftCandidate);
    }
    mkdirSync(`${projectFolder}/review/grip/out`, { recursive: true });
    writeFileSync(`${projectFolder}/review/grip/out/${weapon}-options.json`, `${JSON.stringify([{ name: "now", stance: now }, { name: "natural", stance: next }], null, 1)}\n`);
  }
}
