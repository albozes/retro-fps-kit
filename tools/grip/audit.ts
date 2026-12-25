// Audit of the first-person holds in look.json against the rules in tools/grip/README.md. Prints measured numbers
// only, no verdict: a person judges the pose by eye.
//
// Run: node tools/grip/audit.ts [weapon ...]   (default: all weapons with right-hand targets in weapons.json)
//   --stance <base64url JSON>   stance values over look.json, as the debug launch flag fpStance (one weapon only).
//   --offset <x,y,z>            the view offset of the weapon, as the debug launch flag fpOffset.
//
// For each hand: the palm gap (palm bones only, the game contact measure), the gap of each finger, the deepest cut
// of the hand and of the forearm (`lowerarm`), the wrist excess and the elbows (as fpArms.spec.ts), and the angle of
// the left forearm to the barrel axis (degrees, in the picture and from above: 0 is an arm along the gun). For the right
// hand: the web point and the index pad against their targets, in weapon model space. For the tools: hand points
// outside the search box of weapons.json, and stance values on an edge of the searches of solve.ts and arm.ts.
import { readFileSync } from "node:fs";
import { Box3, Vector3 } from "three";
import { ArmCheck } from "./arm.ts";
import { loadGlb } from "./glb.ts";
import type { StanceData } from "../../packages/client/src/view/stance.ts";
import { gameFolder } from "../build/gameFolder.ts";

const targets = JSON.parse(readFileSync(`${gameFolder}/tools/grip/weapons.json`, "utf8"));
const look = JSON.parse(readFileSync(`${gameFolder}/data/view/look.json`, "utf8"));
const args = process.argv.slice(2);
const stanceFlag = args.indexOf("--stance");
const offsetFlag = args.indexOf("--offset");
const extra: StanceData = stanceFlag >= 0 ? JSON.parse(Buffer.from(args[stanceFlag + 1]!, "base64url").toString()) : {};
const names = args.filter((arg, i) => !arg.startsWith("--") && (stanceFlag < 0 || i !== stanceFlag + 1) && (offsetFlag < 0 || i !== offsetFlag + 1));
const weapons = names.length ? names : Object.keys(targets).filter((key) => key !== "_");

const FINGERS = ["index", "middle", "ring", "pinky", "thumb"];
const r1 = (v: number) => Math.round(v * 10) / 10;

/** Edges of the searches: solveRight (gripShift, pitch) and searchBody (turn, bodyShift). */
const EDGES: Record<string, [number, number][]> = {
  gripShift: [[-0.02, 0.04], [-0.09, 0.03], [-0.07, 0.01]],
  gripPitchDegrees: [[0, 45]],
  bodyTurnDegrees: [[0, 70]],
  bodyShift: [[-0.08, 0.2], [-0.3, 0.05], [-0.15, 0.1]],
};

function edges(stance: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const [key, limits] of Object.entries(EDGES)) {
    const value = stance[key];
    if (value === undefined) continue;
    const list = Array.isArray(value) ? (value as number[]) : [value as number];
    list.forEach((v, i) => {
      const [low, high] = limits[i]!;
      if (v <= low + 1e-6 || v >= high - 1e-6) out.push(`${key}[${i}] ${v} (search ${low} to ${high})`);
    });
  }
  return out;
}

for (const weapon of weapons) {
  const target = targets[weapon];
  const stance = { ...(look.firstPerson.stances[weapon] ?? {}), ...extra };
  const arm = await ArmCheck.load(weapon);
  if (offsetFlag >= 0) arm.setOffset(args[offsetFlag + 1]!.split(",").map(Number));
  const result = arm.check(extra);
  const twoHands = Boolean(stance.leftHand) || Boolean(target.left);
  const gltf = await loadGlb(`${gameFolder}/assets/models/weapons/${weapon}.glb`);
  const bounds = new Box3().setFromObject(gltf.scene);
  const report: Record<string, unknown> = {
    weapon,
    meshBox: [bounds.min.toArray().map((v) => r1(v * 1000) / 1000), bounds.max.toArray().map((v) => r1(v * 1000) / 1000)],
    rightWrist: r1(result.rightWrist),
    rightElbow: Math.round(result.rightElbow * 100) / 100,
    upperArm: result.upperArm,
    nearest: Math.round(result.nearest * 1000) / 1000,
    rightReach: Math.round(result.rightReach * 1000) / 1000,
    searchEdges: edges(stance),
  };
  for (const side of twoHands ? (["r", "l"] as const) : (["r"] as const)) {
    const contact = arm.contact(extra, side);
    const gap = (bone: string) => contact[bone]?.gap ?? Infinity;
    const cut = (bone: string) => contact[bone]?.cut ?? 0;
    const hand: Record<string, unknown> = {
      palmGap: r1(Math.min(gap(`hand_${side}`), gap(`thumb_01_${side}`))),
      handCut: r1(Math.max(...Object.entries(contact).filter(([b]) => !b.startsWith("lowerarm")).map(([, c]) => c.cut))),
      forearmGap: r1(gap(`lowerarm_${side}`)),
      forearmCut: r1(cut(`lowerarm_${side}`)),
      forearmInside: contact[`lowerarm_${side}`]?.inside ?? 0,
    };
    for (const finger of FINGERS) hand[`${finger}Gap`] = r1(Math.min(...[1, 2, 3].map((j) => gap(`${finger}_0${j}_${side}`))));
    // Hand points outside the search box: the solver grid is blind there.
    const box = target[side === "r" ? "right" : "left"]?.box as [number[], number[]] | undefined;
    const bones = [`hand_${side}`, ...FINGERS.flatMap((f) => [1, 2, 3].map((j) => `${f}_0${j}_${side}`)), ...FINGERS.map((f) => `${f}_04_leaf_${side}`)];
    const points = arm.points(bones);
    if (box) {
      const searchBox = new Box3(new Vector3(...box[0]), new Vector3(...box[1]));
      hand.outsideBox = Object.entries(points).filter(([, p]) => !searchBox.containsPoint(new Vector3(...p))).map(([b]) => b);
    } else hand.outsideBox = "no box";
    if (side === "r") {
      const web = new Vector3(...points["index_01_r"]!).lerp(new Vector3(...points["thumb_02_r"]!), 0.5);
      const pad = new Vector3(...points["index_03_r"]!).lerp(new Vector3(...points["index_04_leaf_r"]!), 0.5);
      hand.webPoint = web.toArray().map((v) => Math.round(v * 1000) / 1000);
      hand.webToTarget = r1(web.distanceTo(new Vector3(...target.right.web)) * 1000);
      hand.webBelowTarget = r1((target.right.web[1] - web.y) * 1000);
      hand.padToTrigger = r1(pad.distanceTo(new Vector3(...target.right.trigger)) * 1000);
      hand.wristPoint = points["hand_r"];
    } else {
      hand.wrist = r1(result.leftWrist);
      hand.elbow = Math.round(result.leftElbow * 100) / 100;
      hand.reach = Math.round(result.leftReach * 1000) / 1000;
      hand.wristPoint = points["hand_l"];
      // An arm that lies under the gun has a small angle (README: the body shift for the right arm moves the left shoulder too).
      const barrel = target.left?.barrel as [number[], number[]] | undefined;
      if (barrel) {
        arm.check(extra);
        const { screen, above } = arm.leftForearmAngle(barrel[0], barrel[1]);
        hand.forearmToBarrelScreen = screen;
        hand.forearmToBarrelAbove = above;
        hand.forearmAxisToGun = arm.leftForearmClearance();
        hand.forearmExitShare = arm.leftForearmExit();
        hand.rightForearmExitShare = arm.leftForearmExit("r");
        const angles = arm.check(extra).leftWristAngles;
        if (angles) hand.wristAngles = Object.fromEntries(Object.entries(angles).map(([k, v]) => [k, r1(v)]));
      }
    }
    report[side === "r" ? "right" : "left"] = hand;
  }
  console.log(JSON.stringify(report));
}
