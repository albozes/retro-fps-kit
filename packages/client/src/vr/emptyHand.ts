// An empty hand of the player in a headset: the hand and the forearm of the character model, at the controller.
import { AnimationMixer, Group, Matrix4, Quaternion, SkinnedMesh, Vector3 } from "three";
import type { Object3D } from "three";
import { clone } from "three/addons/utils/SkeletonUtils.js";
import { LEFT_HAND_BONE, RIGHT_HAND_BONE, armTriangles } from "../view/firstPersonArms.ts";
import { turnInWorld } from "../view/armIk.ts";
import { findBone } from "../view/handPose.ts";
import type { Model } from "../view/models.ts";

export class EmptyHand {
  /** The origin is the palm. The fingers point to -z, the thumb is up. */
  readonly root = new Group();
  readonly character: string;
  private readonly shapes: { dispose(): void }[] = [];

  constructor(model: Model, character: string, scale: number, side: "l" | "r") {
    this.character = character;
    const body: Object3D = clone(model.scene);
    body.traverse((object) => {
      if (!(object instanceof SkinnedMesh)) return;
      object.geometry = armTriangles(object, side === "l" ? LEFT_HAND_BONE : RIGHT_HAND_BONE);
      object.castShadow = false;
      object.frustumCulled = false;
      this.shapes.push(object.geometry);
    });
    const clip = model.animations.find(({ name }) => name === "idle");
    if (!clip) throw new Error('The character model has no clip "idle". See skills/make-character/rig.md.');
    const mixer = new AnimationMixer(body);
    mixer.clipAction(clip).play();
    mixer.update(0);
    const hand = findBone(body, `hand_${side}`);
    hand.scale.setScalar(scale);
    body.updateMatrixWorld(true);
    const at = (bone: Object3D) => bone.getWorldPosition(new Vector3());
    // A straight wrist: the clip bends it for a weapon. The forearm turns to the line of the hand, and the hand keeps its own turn.
    const lower = findBone(body, `lowerarm_${side}`);
    const straight = new Quaternion().setFromUnitVectors(at(hand).sub(at(lower)).normalize(), at(findBone(body, `middle_01_${side}`)).sub(at(hand)).normalize());
    turnInWorld(lower, straight);
    lower.updateWorldMatrix(true, true);
    turnInWorld(hand, straight.clone().invert());
    body.updateMatrixWorld(true);
    const wrist = at(hand);
    const knuckle = at(findBone(body, `middle_01_${side}`));
    const forward = knuckle.clone().sub(wrist).normalize();
    const across = new Vector3().crossVectors(forward, at(findBone(body, `thumb_02_${side}`)).sub(wrist)).normalize();
    const up = new Vector3().crossVectors(across, forward);
    // The hand as it is in the model: x right, y to the thumb, z back. Its middle lies between the wrist and the knuckles.
    const own = new Matrix4().makeBasis(across, up, forward.clone().negate()).setPosition(wrist.lerp(knuckle, 0.7));
    own.invert().decompose(body.position, body.quaternion, new Vector3());
    this.root.add(body);
  }

  place(position: Vector3, turn: Quaternion): void {
    this.root.position.copy(position);
    this.root.quaternion.copy(turn);
  }

  dispose(): void {
    this.root.removeFromParent();
    for (const shape of this.shapes) shape.dispose();
  }
}
