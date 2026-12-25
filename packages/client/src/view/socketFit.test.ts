import { Bone, Quaternion, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import tuning from "../data/animation.json" with { type: "json" };
import { GRIP_NODE, gripNode } from "./socketFit.ts";

/** A right hand with the four knuckle bones at `knuckles` plus a spread, and a weapon socket. */
function hand(knuckles: Vector3, socketTurn = new Quaternion()): Bone {
  const handBone = new Bone();
  ["index_01_r", "middle_01_r", "ring_01_r", "pinky_01_r"].forEach((name, index) => {
    const bone = new Bone();
    bone.name = name;
    bone.position.copy(knuckles).add(new Vector3(0, 0, 0.03 * (index - 1.5)));
    handBone.add(bone);
  });
  const socket = new Bone();
  socket.name = "weapon";
  socket.quaternion.copy(socketTurn);
  handBone.add(socket);
  return socket;
}

const reference = new Vector3(...(tuning.gun.gripKnuckles.middle as [number, number, number]));

describe("gripNode", () => {
  it("does not move the weapon on the reference hand", () => {
    expect(gripNode(hand(reference)).position.length()).toBeCloseTo(0, 6);
  });

  it("moves the weapon by the knuckle difference, in socket space, and makes one node", () => {
    const turn = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2);
    const socket = hand(reference.clone().add(new Vector3(0, 0.04, 0)), turn);
    const node = gripNode(socket);
    // Back in hand space, the node is 4 cm further along the hand.
    const inHand = node.position.clone().applyQuaternion(turn);
    expect(inHand.x).toBeCloseTo(0, 6);
    expect(inHand.y).toBeCloseTo(0.04, 6);
    expect(inHand.z).toBeCloseTo(0, 6);
    expect(gripNode(socket)).toBe(node);
    expect(socket.children.filter((child) => child.name === GRIP_NODE)).toHaveLength(1);
  });

  it("fails loudly without the knuckle bones", () => {
    const socket = new Bone();
    new Bone().add(socket);
    expect(() => gripNode(socket)).toThrow("index_01_r");
  });
});
