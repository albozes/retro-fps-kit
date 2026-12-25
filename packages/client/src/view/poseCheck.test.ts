import { describe, expect, it } from "vitest";
import { checkPose, PART_NAMES, partOfBone, skinLabels, volumeOfBone } from "./poseCheck.ts";
import type { BoneFrame, PoseSample, Vec3 } from "./poseCheck.ts";

const BONES = ["spine_01", "upperarm_l", "hand_l", "hand_r"];

interface Mesh {
  positions: number[];
  index: number[];
  part: number[];
  volume: number[];
}

/** An open tube along +y from `base`: 16 points on each of `rings` rings, one bone for all. */
function tube(base: Vec3, radius: number, length: number, bone: string, rings = 6): Mesh {
  const positions: number[] = [];
  const index: number[] = [];
  for (let r = 0; r < rings; r++) {
    for (let k = 0; k < 16; k++) {
      const angle = ((k + 0.5) / 16) * 2 * Math.PI;
      positions.push(base[0] + radius * Math.cos(angle), base[1] + (length * r) / (rings - 1), base[2] + radius * Math.sin(angle));
      if (r > 0) {
        const a = (r - 1) * 16 + k, b = (r - 1) * 16 + ((k + 1) % 16);
        index.push(a, b, b + 16, a, b + 16, a + 16);
      }
    }
  }
  const count = positions.length / 3;
  return { positions, index, part: Array(count).fill(partOfBone(bone)), volume: Array(count).fill(BONES.indexOf(bone)) };
}

function merge(...meshes: Mesh[]): Mesh {
  const out: Mesh = { positions: [], index: [], part: [], volume: [] };
  for (const mesh of meshes) {
    const offset = out.positions.length / 3;
    out.positions.push(...mesh.positions);
    out.index.push(...mesh.index.map((i) => i + offset));
    out.part.push(...mesh.part);
    out.volume.push(...mesh.volume);
  }
  return out;
}

const identity = [0, 0, 0, 1] as const;
const frame = (position: Vec3): BoneFrame => ({ position, quaternion: identity });
// T-pose: the left arm along +x, the toes along +z, up is +y. All bone axes (+y) point up, as the tubes do.
const restBones: Record<string, BoneFrame> = {
  pelvis: frame([0, 1, 0]),
  spine_01: frame([0, 0.9, 0]),
  Head: frame([0, 1.7, 0]),
  foot_l: frame([0.1, 0.1, 0]),
  ball_l: frame([0.1, 0.02, 0.15]),
  upperarm_l: frame([0.2, 1.4, 0]),
  lowerarm_l: frame([0.5, 1.4, 0]),
  hand_l: frame([0.8, 1.4, 0]),
  hand_r: frame([0.5, 1.1, 0]),
};

function sample(rest: Mesh, posed: Mesh, bones = restBones): PoseSample {
  return {
    name: "test",
    rest: rest.positions,
    posed: posed.positions,
    index: rest.index,
    part: rest.part,
    volume: rest.volume,
    volumeBones: BONES,
    props: [],
    bones,
    restBones,
  };
}

// 61 rings: 6 rings in each of the 10 slices, so each cell of the torso volume has 3 points or more.
const TORSO = () => tube([0, 0.9, 0], 0.2, 0.6, "spine_01", 61);

describe("pose check", () => {
  it("names the part and the volume of each bone and of each vertex", () => {
    expect(PART_NAMES[partOfBone("index_02_l")]).toBe("hand_l");
    expect(PART_NAMES[partOfBone("spine_03")]).toBe("torso");
    expect(partOfBone("weapon")).toBe(-1);
    expect(volumeOfBone("index_02_l")).toBe("index_02_l");
    expect(volumeOfBone("ball_leaf_r")).toBe("foot_r");
    expect(volumeOfBone("spine_03")).toBe("spine_03");
    const labels = skinLabels(["spine_01", "hand_r", "thumb_01_r"], [0, 1, 0, 0, 2, 0, 0, 0], [0.3, 0.7, 0, 0, 1, 0, 0, 0]);
    expect([...labels.part].map((p) => PART_NAMES[p])).toEqual(["hand_r", "hand_r"]);
    expect([...labels.volume].map((v) => labels.volumeBones[v])).toEqual(["hand_r", "thumb_01_r"]);
    expect(() => skinLabels(["weapon"], [0, 0, 0, 0], [1, 0, 0, 0])).toThrow(/no part/);
  });

  it("measures how deep a hand lies inside the torso", () => {
    const restHand = tube([0.8, 1.3, 0], 0.04, 0.1, "hand_l");
    const rest = merge(TORSO(), restHand);
    const posed = merge(TORSO(), tube([0.15, 1.3, 0], 0.04, 0.1, "hand_l"));
    const bones = { ...restBones, hand_l: frame([0.15, 1.3, 0]) };
    const report = checkPose(sample(rest, posed, bones));
    const hit = report.penetrations.find((p) => p.pair === "hand_l in torso");
    // The deepest hand point is at radius 0.15 - 0.04 * cos(11.25 degrees) from the torso axis. The torso radius is 0.2.
    expect(hit?.maxDepth).toBeCloseTo(0.2 - 0.15 + 0.04 * Math.cos(Math.PI / 16), 3);
    expect(hit?.vertices).toBe(restHand.part.length);
    expect(report.failures.some((line) => line.startsWith("hand_l in torso"))).toBe(true);
    // Out of the torso: away from its axis, toward +x.
    expect(hit!.push[0]).toBeCloseTo(1, 1);
  });

  it("finds nothing when the hand is outside and when touching parts overlap", () => {
    // The upper arm may touch the torso.
    const mesh = merge(TORSO(), tube([0.8, 1.3, 0], 0.04, 0.1, "hand_l"), tube([0.2, 1.4, 0], 0.05, 0.3, "upperarm_l"));
    const report = checkPose(sample(mesh, mesh));
    expect(report.penetrations).toEqual([]);
    expect(report.failures).toEqual([]);
  });

  it("measures a prop inside the body and ignores it in the hands", () => {
    const mesh = merge(TORSO(), tube([0.5, 1.1, 0], 0.05, 0.1, "hand_r"));
    const gun = tube([0.1, 1.2, 0], 0.02, 0.05, "hand_r", 2);
    const inHand = tube([0.5, 1.12, 0], 0.02, 0.05, "hand_r", 2);
    const report = checkPose({
      ...sample(mesh, mesh),
      props: [{ name: "gun", positions: gun.positions, index: gun.index }, { name: "held", positions: inHand.positions, index: inHand.index }],
    });
    expect(report.penetrations.map((p) => p.pair)).toEqual(["gun in torso"]);
    expect(report.penetrations[0]!.maxDepth).toBeCloseTo(0.2 - 0.1 + 0.02 * Math.cos(Math.PI / 16), 3);
  });

  it("measures the stretch of the skin", () => {
    const hand = tube([0.8, 1.3, 0], 0.05, 0.1, "hand_l");
    const pulled = { ...hand, positions: hand.positions.map((value, i) => (i === 0 ? value + 0.2 : value)) };
    const report = checkPose(sample(hand, pulled));
    const stretch = report.stretch.find((s) => s.part === "hand_l")!;
    expect(stretch.max).toBeGreaterThan(2);
    expect(report.failures).toContain(`hand_l: skin stretched to ${stretch.max.toFixed(2)}x`);
  });

  it("measures the elbow bend, the wrong-way bend and the bend out of the hinge plane", () => {
    const hand = tube([0.8, 1.3, 0], 0.05, 0.1, "hand_l");
    const elbow = (end: Vec3) => {
      const bones = { ...restBones, hand_l: frame(end) };
      return checkPose(sample(hand, hand, bones)).joints.find((j) => j.joint === "lowerarm_l")!;
    };
    expect(elbow([0.8, 1.4, 0]).bend).toBeCloseTo(0, 5);
    // Forward is the natural way for the elbow.
    expect(elbow([0.5, 1.4, 0.3]).bend).toBeCloseTo(90, 5);
    expect(elbow([0.5, 1.4, -0.3]).bend).toBeCloseTo(-90, 5);
    expect(Math.abs(elbow([0.5, 1.7, 0]).outOfPlane)).toBeCloseTo(90, 5);
    const bones = { ...restBones, hand_l: frame([0.5, 1.4, -0.3]) };
    const report = checkPose(sample(hand, hand, bones));
    expect(report.failures).toContain("elbow l: bent -90 degrees the wrong way");
  });
});
