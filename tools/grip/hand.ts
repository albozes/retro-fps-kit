// The first-person hands of a character for the grip solver: the rig in the first frame of `idle`, with the hand
// scale of first person, and the vertices of each hand bone. Same setup as FirstPersonArms in the game.
import { AnimationMixer, Matrix4, Quaternion, SkinnedMesh, Vector3 } from "three";
import type { Bone, Object3D } from "three";
import look from "@game/data/view/look.json" with { type: "json" };
import { loadGlb } from "./glb.ts";

export type Side = "l" | "r";
export const FINGERS = ["index", "middle", "ring", "pinky", "thumb"] as const;
export type Finger = (typeof FINGERS)[number];

/**
 * Bend limits of each joint relative to the rest pose (straight hand), in degrees. Bend is a turn around the local x
 * axis of the bone (measured on the shared rig: the clip curl of each finger joint is within 30 degrees of x).
 * Values: common ranges of motion of the human hand, a little smaller, so a pose does not look forced.
 */
export const LIMITS: Record<Finger, [readonly [number, number], readonly [number, number], readonly [number, number]]> = {
  index: [[-10, 85], [0, 100], [0, 75]],
  middle: [[-10, 85], [0, 100], [0, 75]],
  ring: [[-10, 85], [0, 100], [0, 75]],
  pinky: [[-10, 85], [0, 100], [0, 75]],
  thumb: [[-10, 45], [0, 55], [0, 80]],
};

const X = new Vector3(1, 0, 0);
const Z = new Vector3(0, 0, 1);

export class Hands {
  private readonly mesh: SkinnedMesh;
  private readonly clip = new Map<Bone, Quaternion>();
  /** The bend of each joint in the clip pose, around local x, in degrees. */
  private readonly clipBend = new Map<Bone, number>();
  /** The vertices that follow each bone most. */
  private readonly owned = new Map<string, number[]>();
  private readonly bones = new Map<string, Bone>();

  readonly root: Object3D;

  private constructor(root: Object3D) {
    this.root = root;
    let mesh: SkinnedMesh | undefined;
    root.traverse((object) => {
      if (object instanceof SkinnedMesh && !mesh) mesh = object;
      if ((object as Bone).isBone) this.bones.set(object.name, object as Bone);
    });
    if (!mesh) throw new Error("The character has no skinned mesh.");
    this.mesh = mesh;
    const joints = mesh.geometry.getAttribute("skinIndex");
    const weights = mesh.geometry.getAttribute("skinWeight");
    for (let v = 0; v < joints.count; v += 1) {
      let best = 0;
      let bone = 0;
      for (let j = 0; j < 4; j += 1) {
        const w = weights.getComponent(v, j);
        if (w > best) [best, bone] = [w, joints.getComponent(v, j)];
      }
      const name = mesh.skeleton.bones[bone]!.name;
      if (!this.owned.has(name)) this.owned.set(name, []);
      this.owned.get(name)!.push(v);
    }
  }

  /** Loads a character, poses the first frame of `idle` and scales both hands (first person: `look.firstPerson.handScale`). */
  static async load(path: string, handScale: number = look.firstPerson.handScale): Promise<Hands> {
    const gltf = await loadGlb(path);
    const rest = new Map<string, Quaternion>();
    gltf.scene.traverse((o) => {
      if ((o as Bone).isBone) rest.set(o.name, o.quaternion.clone());
    });
    const clip = gltf.animations.find((item) => item.name === "idle");
    if (!clip) throw new Error("The character has no clip idle.");
    const mixer = new AnimationMixer(gltf.scene);
    mixer.clipAction(clip).play();
    mixer.update(0);
    const hands = new Hands(gltf.scene);
    for (const side of ["l", "r"] as const) hands.bone(`hand_${side}`).scale.setScalar(handScale);
    for (const [name, bone] of hands.bones) {
      hands.clip.set(bone, bone.quaternion.clone());
      const delta = rest.get(name)!.clone().invert().multiply(bone.quaternion);
      const angle = 2 * Math.atan2(new Vector3(delta.x, delta.y, delta.z).dot(X), delta.w);
      hands.clipBend.set(bone, (angle * 180) / Math.PI);
    }
    gltf.scene.updateMatrixWorld(true);
    return hands;
  }

  bone(name: string): Bone {
    const bone = this.bones.get(name);
    if (!bone) throw new Error(`The rig has no bone "${name}".`);
    return bone;
  }

  /** Puts the hand and finger bones of one side back to the clip pose. */
  reset(side: Side): void {
    for (const finger of FINGERS) for (const j of [1, 2, 3]) this.bone(`${finger}_0${j}_${side}`).quaternion.copy(this.clip.get(this.bone(`${finger}_0${j}_${side}`))!);
    this.bone(`hand_${side}`).updateMatrixWorld(true);
  }

  /** The bend of a joint around its local x axis, in degrees, relative to the rest pose. */
  bend(name: string): number {
    const bone = this.bone(name);
    const delta = this.clip.get(bone)!.clone().invert().multiply(bone.quaternion);
    return this.clipBend.get(bone)! + (2 * Math.atan2(new Vector3(delta.x, delta.y, delta.z).dot(X), delta.w) * 180) / Math.PI;
  }

  /**
   * Sets the bend of a joint (degrees, relative to rest), and a spread around the local z axis relative to the clip
   * pose (degrees, + toward the thumb side on the right hand). The clip roll of the joint stays.
   */
  setBend(name: string, degrees: number, spread = 0): void {
    const bone = this.bone(name);
    const delta = ((degrees - this.clipBend.get(bone)!) * Math.PI) / 180;
    bone.quaternion
      .copy(this.clip.get(bone)!)
      .multiply(new Quaternion().setFromAxisAngle(Z, (spread * Math.PI) / 180))
      .multiply(new Quaternion().setFromAxisAngle(X, delta));
    bone.updateMatrixWorld(true);
  }

  /** The spread of a joint around its local z axis relative to the clip pose, in degrees. */
  spread(name: string): number {
    const bone = this.bone(name);
    const delta = this.clip.get(bone)!.clone().invert().multiply(bone.quaternion);
    return (2 * Math.atan2(new Vector3(delta.x, delta.y, delta.z).dot(Z), delta.w) * 180) / Math.PI;
  }

  /** The world direction of the local z axis of a bone: its spread axis. */
  spreadAxis(name: string): Vector3 {
    this.bone(name).updateWorldMatrix(true, false);
    return Z.clone().transformDirection(this.bone(name).matrixWorld);
  }

  /** Places the hand bone of one side at a world transform (scale stays). The finger bones follow. */
  placeHand(side: Side, world: Matrix4): void {
    const hand = this.bone(`hand_${side}`);
    const parent = hand.parent!;
    parent.updateWorldMatrix(true, false);
    const local = parent.matrixWorld.clone().invert().multiply(world);
    const scale = hand.scale.clone();
    local.decompose(hand.position, hand.quaternion, new Vector3());
    hand.scale.copy(scale);
    hand.updateMatrixWorld(true);
  }

  /** The vertices that follow a bone most. */
  vertices(bone: string): readonly number[] {
    return this.owned.get(bone) ?? [];
  }

  /** The world position of a vertex in the current pose. */
  vertex(index: number, out: Vector3): Vector3 {
    return this.mesh.getVertexPosition(index, out).applyMatrix4(this.mesh.matrixWorld);
  }

  /** The world transform of a bone without scale. */
  frame(name: string): Matrix4 {
    const bone = this.bone(name);
    bone.updateWorldMatrix(true, false);
    const position = new Vector3();
    const turn = new Quaternion();
    bone.matrixWorld.decompose(position, turn, new Vector3());
    return new Matrix4().compose(position, turn, new Vector3(1, 1, 1));
  }

  /** The world position of a bone head. */
  head(name: string): Vector3 {
    this.bone(name).updateWorldMatrix(true, false);
    return new Vector3().setFromMatrixPosition(this.bone(name).matrixWorld);
  }

  /** The world direction of the local x axis of a bone: its bend axis. */
  bendAxis(name: string): Vector3 {
    this.bone(name).updateWorldMatrix(true, false);
    return X.clone().transformDirection(this.bone(name).matrixWorld);
  }
}
