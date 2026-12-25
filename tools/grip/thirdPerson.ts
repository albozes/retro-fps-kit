// The third-person hold of a two-hand weapon in Node: the same clip pose, aim and hold code (twoHandHold.ts) as
// CharacterView, without a renderer. The hold search (tpOptions.ts) scores poses with it.
import { AnimationMixer, Box3, Group, Mesh, Object3D, Quaternion, SkinnedMesh, Triangle, Vector3 } from "three";
import type { Bone } from "three";
import tuning from "../../packages/client/src/data/animation.json" with { type: "json" };
import { armChain, findBone, handContact, turnBoneInRoot, wristRest } from "../../packages/client/src/view/handPose.ts";
import { bodyShape } from "../../packages/client/src/view/bodyShape.ts";
import { CHEST_BONE, holdErrors, holdTwoHands, holdWristFit } from "../../packages/client/src/view/twoHandHold.ts";
import type { HoldData, HoldRig } from "../../packages/client/src/view/twoHandHold.ts";
import type { StanceData } from "../../packages/client/src/view/stance.ts";
import type { ArmResult } from "./arm.ts";
import type { ArmModel } from "./solve.ts";
import { DistanceGrid } from "./sdf.ts";
import { loadGlb } from "./glb.ts";
import { gripNode } from "../../packages/client/src/view/socketFit.ts";
import { gameFolder } from "../build/gameFolder.ts";
import { DEFAULT_CHARACTER, getCharacter } from "@kit/sim";

const X_AXIS = new Vector3(1, 0, 0);
/** The default left-hand turn of third person (animation.json, gun.grips.l). */
const DEFAULT_LEFT = new Quaternion(...(tuning.gun.grips.l.rotation as [number, number, number, number])).normalize();
/** Body parts that may touch the weapon: the hands and the fingers. */
const HAND_BONE = /^(hand|index|middle|ring|pinky|thumb)_/;

export interface HoldResult {
  /** Meters from each hand to its target. */
  right: number;
  left: number;
  /** Degrees past the wrist limits. */
  rightWrist: number;
  leftWrist: number;
  /** Shoulder-to-wrist distance as a share of the arm length: near 1 is a straight arm. */
  rightStretch: number;
  leftStretch: number;
  /** The clavicle turn from the clip pose, in degrees: the shoulder that the IK pulls forward. */
  rightShrug: number;
  leftShrug: number;
}

export class ThirdPersonCheck implements ArmModel {
  readonly rig: HoldRig;
  readonly weapon: Object3D;
  /** The left grip of the weapon in model space (the `grip_l` point). */
  readonly gripModel: Vector3;
  /** The hold that `check` and `cuts` use, with their values over it. */
  base: HoldData = { socket: [0.15, -0.3, -0.3] };
  pitch = 0;
  private readonly meshes: SkinnedMesh[] = [];
  private readonly clipPose: { bone: Bone; turn: Quaternion }[] = [];
  private readonly aimBones: { bone: Bone; part: number }[];
  private readonly clavicles: { r: Quaternion; l: Quaternion };
  private grid: DistanceGrid | undefined;

  private constructor(body: Object3D, weapon: Object3D, gripModel: Vector3) {
    const root = new Group();
    root.add(body);
    body.traverse((object) => {
      if (object instanceof SkinnedMesh) this.meshes.push(object);
      if ((object as Bone).isBone) this.clipPose.push({ bone: object as Bone, turn: (object as Bone).quaternion.clone() });
    });
    const skeleton = this.meshes[0]!.skeleton;
    const right = armChain(body, "r");
    const left = armChain(body, "l");
    // As CharacterView: the elbow prefers "down" and keeps the forearm out of the torso.
    const torso = bodyShape(this.meshes[0]!);
    const fit = (side: "l" | "r", chain: typeof right) => holdWristFit(side, wristRest(skeleton, chain), torso);
    const socket = gripNode(findBone(body, "weapon"));
    // As CharacterView: the weapon model hangs in a holder in the socket. `applyGrip` places the holder.
    const held = new Group();
    held.add(weapon);
    socket.add(held);
    this.rig = { root, body, chest: findBone(body, CHEST_BONE), right, left, socket, weapon: held, wrist: { r: fit("r", right), l: fit("l", left) }, torso };
    this.aimBones = Object.entries(tuning.aimPitchParts).map(([name, part]) => ({ bone: findBone(body, name), part }));
    this.weapon = held;
    this.gripModel = gripModel;
    this.clavicles = { r: right.clavicle.quaternion.clone(), l: left.clavicle.quaternion.clone() };
  }

  /** Loads a character in the first frame of a clip, with a weapon in the right hand. */
  static async load(weapon: string, character = DEFAULT_CHARACTER, clip = "idle"): Promise<ThirdPersonCheck> {
    const gltf = await loadGlb(`${gameFolder}/assets/models/${getCharacter(character).model}.glb`);
    const source = gltf.animations.find((item) => item.name === clip);
    if (!source) throw new Error(`${character}.glb has no clip "${clip}".`);
    const mixer = new AnimationMixer(gltf.scene);
    mixer.clipAction(source).play();
    mixer.update(0);
    const model = (await loadGlb(`${gameFolder}/assets/models/weapons/${weapon}.glb`)).scene;
    model.updateMatrixWorld(true);
    const grip = model.getObjectByName("grip_l");
    if (!grip) throw new Error(`${weapon}.glb has no "grip_l" point.`);
    return new ThirdPersonCheck(gltf.scene, model, grip.getWorldPosition(new Vector3()));
  }

  /**
   * Puts the character in the clip pose, aims and holds. All world matrices are current after it. `holdPitch` turns
   * only the hold (the calm hold of CharacterView keeps the aim and turns the hold down). `clear`: the calm hold
   * moves the weapon out of the torso (`holdTwoHands`).
   */
  pose(data: HoldData, pitch = this.pitch, holdPitch = pitch, clear = false): void {
    for (const { bone, turn } of this.clipPose) bone.quaternion.copy(turn);
    this.rig.root.updateMatrixWorld(true);
    for (const { bone, part } of this.aimBones) turnBoneInRoot(this.rig.root, bone, X_AXIS, pitch * part);
    holdTwoHands(this.rig, holdPitch, data, this.gripModel, DEFAULT_LEFT, clear);
    // The renderer does this before each frame. A skinned mesh in "attached" bind mode needs it for its vertices.
    this.rig.root.updateMatrixWorld(true);
  }

  /** Poses a hold and measures the arms. */
  measure(data: HoldData, pitch = this.pitch): HoldResult {
    this.pose(data, pitch);
    const errors = holdErrors(this.rig, pitch, data, this.gripModel, DEFAULT_LEFT);
    const stretch = (chain: HoldRig["right"]) => {
      const shoulder = chain.upper.getWorldPosition(new Vector3());
      const elbow = chain.lower.getWorldPosition(new Vector3());
      const wrist = chain.hand.getWorldPosition(new Vector3());
      return shoulder.distanceTo(wrist) / (shoulder.distanceTo(elbow) + elbow.distanceTo(wrist));
    };
    const shrug = (side: "r" | "l") =>
      (this.rig[side === "r" ? "right" : "left"].clavicle.quaternion.angleTo(this.clavicles[side]) * 180) / Math.PI;
    return {
      ...errors,
      rightWrist: errors.rightWrist,
      leftWrist: errors.leftWrist,
      rightStretch: stretch(this.rig.right),
      leftStretch: stretch(this.rig.left),
      rightShrug: shrug("r"),
      leftShrug: shrug("l"),
    };
  }

  /**
   * The deepest cut of the body (all but the hands) into the weapon, and the smallest gap of the torso to it, in
   * millimeters, for the last pose. The forearms may touch the weapon, the torso and the upper arms keep 1 cm.
   */
  bodyClearance(): { cut: number; torsoGap: number; worst: string } {
    this.grid ??= this.weaponGrid();
    const toWeapon = this.weapon.matrixWorld.clone().invert();
    const point = new Vector3();
    let cut = 0;
    let torsoGap = Infinity;
    let worst = "";
    for (const mesh of this.meshes) {
      const joints = mesh.geometry.getAttribute("skinIndex");
      const weights = mesh.geometry.getAttribute("skinWeight");
      const count = mesh.geometry.getAttribute("position").count;
      for (let v = 0; v < count; v += 3) {
        let best = 0;
        let bone = 0;
        for (let j = 0; j < 4; j += 1) {
          const weight = weights.getComponent(v, j);
          if (weight > best) [best, bone] = [weight, joints.getComponent(v, j)];
        }
        const name = mesh.skeleton.bones[bone]?.name ?? "";
        // The right forearm meets the butt of the grip in each hold (the grip is fixed in the hand): not a hold error.
        if (HAND_BONE.test(name) || name === "lowerarm_r") continue;
        mesh.getVertexPosition(v, point).applyMatrix4(mesh.matrixWorld).applyMatrix4(toWeapon);
        const distance = this.grid.at(point);
        if (-distance * 1000 > cut) [cut, worst] = [-distance * 1000, name];
        if (!name.startsWith("lowerarm_")) torsoGap = Math.min(torsoGap, distance * 1000);
      }
    }
    return { cut, torsoGap, worst };
  }

  private weaponGrid(): DistanceGrid {
    const triangles: Triangle[] = [];
    const inverse = this.weapon.matrixWorld.clone().invert();
    this.weapon.traverse((object) => {
      if (!(object instanceof Mesh)) return;
      const position = object.geometry.getAttribute("position");
      const index = object.geometry.getIndex();
      const count = index ? index.count : position.count;
      const toWeapon = inverse.clone().multiply(object.matrixWorld);
      const corner = (i: number) => new Vector3().fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(toWeapon);
      for (let i = 0; i + 2 < count; i += 3) triangles.push(new Triangle(corner(i), corner(i + 1), corner(i + 2)));
    });
    const box = new Box3();
    for (const triangle of triangles) box.expandByPoint(triangle.a).expandByPoint(triangle.b).expandByPoint(triangle.c);
    box.expandByScalar(0.03);
    return new DistanceGrid(triangles, box, 0.004, 0.03);
  }

  /** The left-hand search of solve.ts: `values.leftHand` and `values.fingers` go over the base hold. */
  check(values: StanceData): ArmResult {
    const result = this.measure(this.withValues(values));
    return {
      rightWrist: result.rightWrist,
      leftWrist: result.leftWrist,
      rightReach: result.right,
      leftReach: result.left,
      upperArm: 0,
      nearest: Infinity,
      rightElbow: Infinity,
      leftElbow: Infinity,
    };
  }

  cuts(values: StanceData, side: "l" | "r"): Record<string, number> {
    this.pose(this.withValues(values));
    const contact = handContact(this.meshes, this.weapon, [side])[side];
    return Object.fromEntries(Object.entries(contact).map(([bone, item]) => [bone, item.cut]));
  }

  private withValues(values: StanceData): HoldData {
    // The left-hand search gives the left-hand fingers. The base hold keeps the right-hand fingers.
    const base = (this.base.fingers ?? []).filter((turn) => !values.fingers || turn.bone.endsWith("_r"));
    const fingers = [...base, ...(values.fingers ?? [])];
    return { ...this.base, ...(values.leftHand ? { leftHand: values.leftHand } : {}), ...(fingers.length ? { fingers } : {}) };
  }
}
