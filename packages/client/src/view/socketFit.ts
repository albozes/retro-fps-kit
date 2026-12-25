// The weapon socket of a character, fitted to its hand. No browser imports: tools/grip/thirdPerson.ts uses it in Node.
import { Object3D, Quaternion, Vector3 } from "three";
import tuning from "../data/animation.json" with { type: "json" };

/** The name of the fitted grip node, a child of the weapon socket bone. */
export const GRIP_NODE = "weapon_grip";
const KNUCKLES = ["index_01_r", "middle_01_r", "ring_01_r", "pinky_01_r"];

/**
 * The grip node of a weapon socket bone: a child of the socket, moved by the difference between the knuckles of this
 * hand and the knuckles of the hand that the grips were solved on (`gun.gripKnuckles`, animation.json). The rig puts
 * the socket at one place from the wrist on each model, but the palms differ in length (6.5 to 11 cm). The weapon
 * hangs in this node, so it sits under the fingers of each hand, as on the reference hand. The clips set the socket
 * bone in each frame (a `weapon.position` track), so the move is on a child node, not on the bone.
 * Makes the node once and returns the same node after that.
 */
export function gripNode(socket: Object3D): Object3D {
  const found = socket.children.find((child) => child.name === GRIP_NODE);
  if (found) return found;
  const hand = socket.parent;
  if (!hand) throw new Error("The weapon socket has no hand bone.");
  const middle = new Vector3();
  for (const name of KNUCKLES) {
    const bone = hand.children.find((child) => child.name === name);
    if (!bone) throw new Error(`The right hand has no bone "${name}". See skills/make-character/rig.md.`);
    middle.addScaledVector(bone.position, 1 / KNUCKLES.length);
  }
  // The difference is in hand space. The node is in socket space: turn it back by the socket turn.
  middle.sub(new Vector3(...(tuning.gun.gripKnuckles.middle as [number, number, number])));
  middle.applyQuaternion(new Quaternion().copy(socket.quaternion).invert()).divide(socket.scale);
  const node = new Object3D();
  node.name = GRIP_NODE;
  node.position.copy(middle);
  socket.add(node);
  return node;
}
