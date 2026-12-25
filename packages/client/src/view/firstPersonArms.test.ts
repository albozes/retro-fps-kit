import { describe, expect, it } from "vitest";
import look from "@game/data/view/look.json" with { type: "json" };
import rig from "@game/data/view/rig.json" with { type: "json" };
import type { FingerTurn } from "./firstPersonArms.ts";

const bones = new Set(rig.bones.map((bone) => bone.name));
const stances = look.firstPerson.stances as Record<
  string,
  { triggerFinger?: readonly FingerTurn[]; fingers?: readonly FingerTurn[] }
>;
const sets: [string, readonly FingerTurn[]][] = [
  ["default", look.firstPerson.triggerFinger],
  ...Object.entries(stances).flatMap(([weapon, stance]) =>
    stance.triggerFinger ? [[weapon, stance.triggerFinger] as [string, readonly FingerTurn[]]] : [],
  ),
];

describe("first-person trigger finger", () => {
  it.each(sets)("%s: each turn names a right-hand finger bone of the rig and has an axis", (_name, turns) => {
    expect(turns.length).toBeGreaterThan(0);
    for (const turn of turns) {
      expect(bones.has(turn.bone)).toBe(true);
      expect(turn.bone).toMatch(/^index_0[1-3]_r$/);
      expect(turn.axis).toHaveLength(3);
      expect(Math.hypot(...turn.axis)).toBeGreaterThan(0.5);
    }
  });
});

const fingerSets = Object.entries(stances).flatMap(([weapon, stance]) =>
  stance.fingers ? [[weapon, stance.fingers] as [string, readonly FingerTurn[]]] : [],
);
// it.each needs one case. Without finger poses in the data, the one case has no turns.
if (fingerSets.length === 0) fingerSets.push(["no finger poses", []]);

describe("first-person finger poses", () => {
  it.each(fingerSets)("%s: each turn names a finger bone of the rig and has a unit axis", (_name, turns) => {
    for (const turn of turns) {
      expect(bones.has(turn.bone)).toBe(true);
      expect(turn.bone).toMatch(/^(thumb|index|middle|ring|pinky)_0[1-3]_[lr]$/);
      expect(Math.hypot(...turn.axis)).toBeCloseTo(1, 2);
    }
  });
});

describe("weaponToSocket", () => {
  it("puts the weapon origin at the socket offset plus the shift and turns the muzzle up by the pitch", async () => {
    const { Matrix4, Vector3 } = await import("three");
    const { weaponToSocket } = await import("./firstPersonArms.ts");
    const tuning = (await import("../data/animation.json", { with: { type: "json" } })).default;
    const [x, y, z] = tuning.gun.socketOffset as [number, number, number];
    const socketFromModel = new Matrix4().copy(weaponToSocket([0.03, -0.02, -0.04], 15)).invert();
    const origin = new Vector3().applyMatrix4(socketFromModel);
    expect(origin.x).toBeCloseTo(x + 0.03, 6);
    expect(origin.y).toBeCloseTo(y - 0.02, 6);
    expect(origin.z).toBeCloseTo(z - 0.04, 6);
    // The model muzzle is -z. In socket space it points forward (y) and 15 degrees up (z).
    const muzzle = new Vector3(0, 0, -1).transformDirection(socketFromModel);
    const pitch = (15 * Math.PI) / 180;
    expect(muzzle.x).toBeCloseTo(0, 6);
    expect(muzzle.y).toBeCloseTo(Math.cos(pitch), 6);
    expect(muzzle.z).toBeCloseTo(Math.sin(pitch), 6);
  });
});
