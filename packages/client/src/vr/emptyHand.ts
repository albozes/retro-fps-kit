// An empty hand of the player in a headset: the hand and the forearm of the character model, at the controller. In a menu,
// it points with the finger.
import { Group, Matrix4, Quaternion, SkinnedMesh, Vector3 } from "three";
import type { Bone, Object3D } from "three";
import { clone } from "three/addons/utils/SkeletonUtils.js";
import data from "../data/vr.json" with { type: "json" };
import { LEFT_HAND_BONE, RIGHT_HAND_BONE, armTriangles } from "../view/firstPersonArms.ts";
import { hangForearm } from "../view/realArm.ts";
import { turnInWorld } from "../view/armIk.ts";
import { findBone } from "../view/handPose.ts";
import type { Model } from "../view/models.ts";

export class EmptyHand {
  /** The origin is the palm. The fingers point to -z, the thumb is up. */
  readonly root = new Group();
  readonly character: string;
  /** The end of the index finger, from the origin. */
  readonly tip: Vector3;
  private readonly shapes: { dispose(): void }[] = [];
  private readonly side: "l" | "r";
  private readonly arm: { readonly upper: Bone; readonly lower: Bone; readonly hand: Bone };
  /** The arm with a straight wrist. Each picture starts from it. */
  private readonly rest: { readonly at: Vector3; readonly upper: Quaternion; readonly hand: Quaternion };

  constructor(model: Model, character: string, scale: number, side: "l" | "r", points = false) {
    this.character = character;
    this.side = side;
    const body: Object3D = clone(model.scene);
    body.traverse((object) => {
      if (!(object instanceof SkinnedMesh)) return;
      object.geometry = armTriangles(object, side === "l" ? LEFT_HAND_BONE : RIGHT_HAND_BONE);
      object.castShadow = false;
      object.frustumCulled = false;
      this.shapes.push(object.geometry);
    });
    // The rest pose of the rig: a straight wrist and a flat hand. A clip holds a weapon, and an empty hand looks painful then.
    body.traverse((object) => object instanceof SkinnedMesh && object.skeleton.pose());
    const hand = findBone(body, `hand_${side}`);
    hand.scale.setScalar(scale);
    body.updateMatrixWorld(true);
    const at = (bone: Object3D) => bone.getWorldPosition(new Vector3());
    this.relax(body, side, at, points);
    const wrist = at(hand);
    const knuckle = at(findBone(body, `middle_01_${side}`));
    const forward = knuckle.clone().sub(wrist).normalize();
    const across = new Vector3().crossVectors(forward, at(findBone(body, `thumb_02_${side}`)).sub(wrist)).normalize();
    const up = new Vector3().crossVectors(across, forward);
    // The hand as it is in the model: x right, y to the thumb, z back. Its middle lies between the wrist and the knuckles.
    const own = new Matrix4().makeBasis(across, up, forward.clone().negate()).setPosition(wrist.lerp(knuckle, 0.7));
    own.invert().decompose(body.position, body.quaternion, new Vector3());
    this.root.add(body);
    this.root.updateMatrixWorld(true);
    const last = at(findBone(body, `index_03_${side}`));
    // The last bone starts at the last joint. The finger goes on for nearly the length of the bone before.
    this.tip = last.clone().add(last.clone().sub(at(findBone(body, `index_02_${side}`))).multiplyScalar(0.95));
    this.arm = { upper: findBone(body, `upperarm_${side}`), lower: findBone(body, `lowerarm_${side}`), hand };
    this.rest = { at: this.arm.upper.position.clone(), upper: this.arm.upper.quaternion.clone(), hand: hand.quaternion.clone() };
  }

  /** The fingers bend a little to the palm, the little finger most, as in a hand that hangs. Or all but the first one close. */
  private relax(body: Object3D, side: "l" | "r", at: (bone: Object3D) => Vector3, points: boolean): void {
    const ahead = at(findBone(body, `middle_01_${side}`)).sub(at(findBone(body, `hand_${side}`))).normalize();
    const row = at(findBone(body, `pinky_01_${side}`)).sub(at(findBone(body, `index_01_${side}`)));
    const back = new Vector3().crossVectors(ahead, row).multiplyScalar(side === "l" ? 1 : -1).normalize();
    const hinge = new Vector3().crossVectors(back, ahead).normalize();
    data.relaxed.fingers.forEach((name, finger) => {
      const { degrees: bends, more } = points ? { degrees: finger === 0 ? data.pointing.index : data.pointing.others, more: 0 } : data.relaxed;
      bends.forEach((degrees, joint) => {
        const angle = ((degrees + finger * more) * Math.PI) / 180;
        turnInWorld(findBone(body, `${name}_0${joint + 1}_${side}`), new Quaternion().setFromAxisAngle(hinge, angle));
      });
    });
    body.updateMatrixWorld(true);
  }

  place(position: Vector3, turn: Quaternion, head: Object3D): void {
    this.root.position.copy(position);
    this.root.quaternion.copy(turn);
    const { upper, lower, hand } = this.arm;
    upper.position.copy(this.rest.at);
    upper.quaternion.copy(this.rest.upper);
    hand.quaternion.copy(this.rest.hand);
    hangForearm(upper, lower, hand, head, this.side === "r" ? 1 : -1);
  }

  dispose(): void {
    this.root.removeFromParent();
    for (const shape of this.shapes) shape.dispose();
  }
}
