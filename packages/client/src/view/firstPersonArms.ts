import { AnimationMixer, Group, Matrix4, Quaternion, SkinnedMesh, Vector3 } from "three";
import type { Bone, BufferGeometry, MeshLambertMaterial, Object3D, PerspectiveCamera } from "three";
import { clone } from "three/addons/utils/SkeletonUtils.js";
import { EYE_HEIGHT } from "@kit/sim";
import tuning from "../data/animation.json" with { type: "json" };
import look from "@game/data/view/look.json" with { type: "json" };
import { solveArm, wristExcess, wristPose } from "./armIk.ts";
import type { ArmChain, Wrist, WristFit, WristLimits } from "./armIk.ts";
import { wearCostume } from "./costume.ts";
import { copyMaterial } from "./materials.ts";
import type { Model } from "./models.ts";
import { weaponToSocket } from "./weaponSocket.ts";
import { hangForearm } from "./realArm.ts";
import { armChain, findBone, handContact, restTurn, turnFingers, wristRest } from "./handPose.ts";
import type { BoneContact, FingerTurn } from "./handPose.ts";

export { weaponToSocket };
export type { FingerTurn };

/** The arm bones. A triangle shows in first person only when each of its corners follows one of these bones most. */
const ARM_BONE = /^(upperarm|lowerarm|hand|index|middle|ring|pinky|thumb)_/;
/** The hand and the forearm, for a headset: the real shoulder is not where the model has it. */
export const RIGHT_HAND_BONE = /^(lowerarm|hand|index|middle|ring|pinky|thumb)_(.*_)?r$/;
export const LEFT_HAND_BONE = /^(lowerarm|hand|index|middle|ring|pinky|thumb)_(.*_)?l$/;
const HAND_BONE = /^(lowerarm|hand|index|middle|ring|pinky|thumb)_(.*_)?[lr]$/;
const RIGHT_ARM_BONE = /^(upperarm|lowerarm|hand|index|middle|ring|pinky|thumb)_(.*_)?r$/;


/** How the first-person arms hold a weapon. */
export interface Stance {
  /** The left hand holds the left grip. Without it, the left arm does not show. */
  readonly bothHands: boolean;
  /** The body turns to the right around the eye, in radians, so the left shoulder comes forward. */
  readonly bodyTurn: number;
  /**
   * Moves the body in camera space (x right, y up, -z forward), in meters, after the turn. A two-hand stance moves the
   * body down, so the left shoulder and the upper arm stay below the bottom edge of the view.
   */
  readonly bodyShift: Vector3;
  /**
   * Moves only the left shoulder (the left clavicle bone) in camera space, in meters, after `bodyShift`. A long gun
   * moves the body to frame right for the right arm. That also puts the left shoulder behind the gun, and the left
   * forearm then lies under the barrel. This value brings the left shoulder back to frame left.
   */
  readonly leftShoulderShift: Vector3;
  /**
   * The wrist limits of the left hand: the arm IK and the wrist check use them. Most holds use `gun.wristLimits`. A
   * hold with the left forearm off the gun bends the left wrist more.
   */
  readonly leftWristLimits: WristLimits;
  /** Turns that put the index finger on the trigger, in order. The clip pose has it along the frame. */
  readonly triggerFinger: readonly FingerTurn[];
  /**
   * Turns of the finger bones of both hands, in order, after `triggerFinger`. They come from
   * the grip tools (tools/grip/README.md) or from Blender.
   */
  readonly fingers: readonly FingerTurn[];
  /** Weapon model space to socket space. Make it with `weaponToSocket`. */
  readonly modelToSocket: Matrix4;
  /** The left-hand turn relative to the socket. */
  readonly leftTurn: Quaternion;
}
/** The clip that gives the finger pose. Its first frame holds a pistol. */
const POSE_CLIP = "idle";
const reach = { arm: tuning.gun.reach.arm, clavicle: (tuning.gun.reach.clavicleDegrees * Math.PI) / 180 };
const WRIST_LIMITS: WristLimits = tuning.gun.wristLimits;
/** The left-hand turn relative to the socket, when the stance does not give one. */
export const DEFAULT_LEFT_TURN = new Quaternion(
  ...(tuning.gun.grips.l.rotation as [number, number, number, number]),
).normalize();
/** The scale of both hands. The character hands are large for the weapons in first person. */
const HAND_SCALE: number = look.firstPerson.handScale;
/** The cost weight of an elbow that does not point down in the view. See `WristFit.pole`. */
const ELBOW_DOWN_WEIGHT: number = look.firstPerson.elbowDownWeight;

const socketWorld = new Matrix4();
const handWorld = new Matrix4();
const position = new Vector3();
const turn = new Quaternion();
const scale = new Vector3();
const ONE = new Vector3(1, 1, 1);

/** A copy of the geometry with only the triangles of the bones that `bones` accepts. */
export function armTriangles(mesh: SkinnedMesh, accept: RegExp): BufferGeometry {
  const geometry = mesh.geometry.clone();
  const indices = mesh.geometry.getIndex();
  const joints = geometry.getAttribute("skinIndex");
  const weights = geometry.getAttribute("skinWeight");
  const bones = mesh.skeleton.bones;
  const corners = indices ? indices.count : geometry.getAttribute("position").count;
  const corner = (i: number) => (indices ? indices.getX(i) : i);
  const isArm = (vertex: number) => {
    let best = 0;
    let bone = 0;
    for (let j = 0; j < 4; j += 1) {
      const weight = weights.getComponent(vertex, j);
      if (weight > best) [best, bone] = [weight, joints.getComponent(vertex, j)];
    }
    return accept.test(bones[bone]?.name ?? "");
  };
  const kept: number[] = [];
  for (let i = 0; i + 2 < corners; i += 3) {
    const triangle = [corner(i), corner(i + 1), corner(i + 2)];
    if (triangle.every(isArm)) kept.push(...triangle);
  }
  geometry.setIndex(kept);
  return geometry;
}

/**
 * The arms of the player's own character in first person. Each frame, arm IK puts the right hand on the weapon
 * origin (the right-hand grip). With a two-hand stance, the left hand goes on the left grip of the weapon.
 * The body is part of the camera: its feet are an eye height below the camera.
 * The hands are smaller than in third person (`look.firstPerson.handScale`), so they fit the weapons in the view.
 */
export class FirstPersonArms {
  readonly root = new Group();
  readonly character: string;
  /** The costume color of the sleeves (`costume.ts`). */
  readonly costume: number;
  private readonly right: ArmChain;
  private readonly left: ArmChain;
  /** The left wrist limits of the last `update`. See `Stance.leftWristLimits`. */
  private leftLimits: WristLimits = WRIST_LIMITS;
  /** The rest place of the left clavicle bone. See `moveLeftShoulder`. */
  private readonly leftShoulderRest: Vector3;
  /** The place of the right upper arm bone. `straightWrist` moves it. */
  private readonly upperHome: Vector3;
  private readonly leftUpperHome: Vector3;
  /** The turn of each forearm in the upper arm, in the rest pose. */
  private readonly elbowRest: { readonly r: Quaternion; readonly l: Quaternion };
  private readonly socket: Bone;
  /** The clip pose of the arm and right-hand bones. Each frame starts from it, so the IK does not drift. */
  private readonly pose: { bone: Bone; turn: Quaternion }[] = [];
  private readonly body: Object3D;
  private readonly disposables: { dispose(): void }[] = [];
  /** The body position in camera space without a shift. */
  private readonly home = new Vector3();
  /** Each skinned mesh with its geometry for both arms and for the right arm only. */
  private readonly meshes: { mesh: SkinnedMesh; both: BufferGeometry; right: BufferGeometry; hand?: BufferGeometry; hands?: BufferGeometry }[] = [];
  private bothHands = true;
  /** Only the right hand and its forearm show (a headset). */
  set handOnly(only: boolean) {
    if (only === this.onlyHand) return;
    this.onlyHand = only;
    this.chooseShape();
  }
  private onlyHand = false;
  /** In a headset, the left hand holds the front of the weapon. Else it is free and does not show here. */
  set leftHolds(holds: boolean) {
    if (holds === this.leftHeld) return;
    this.leftHeld = holds;
    this.chooseShape();
  }
  private leftHeld = false;
  /** The head in a headset. The forearm goes to the elbow below it. */
  head: Object3D | undefined;

  private chooseShape(): void {
    for (const entry of this.meshes) {
      if (this.onlyHand && !entry.hand) {
        // The index of the full geometry is gone from the mesh, but the right arm holds all triangles of the hand.
        entry.mesh.geometry = entry.right;
        entry.hand = armTriangles(entry.mesh, RIGHT_HAND_BONE);
        this.disposables.push(entry.hand);
      }
      if (this.onlyHand && this.leftHeld && !entry.hands) {
        entry.mesh.geometry = entry.both;
        entry.hands = armTriangles(entry.mesh, HAND_BONE);
        this.disposables.push(entry.hands);
      }
      entry.mesh.geometry = this.onlyHand ? (this.leftHeld && this.bothHands ? entry.hands! : entry.hand!) : this.bothHands ? entry.both : entry.right;
    }
  }
  private modelToSocket = weaponToSocket();
  /** The wrist data of each hand. The rest turn is the local turn of the hand in the rest pose of the rig. */
  private readonly elbowDown = { direction: new Vector3(), weight: ELBOW_DOWN_WEIGHT };
  private readonly wrist: { r: WristFit; l: WristFit } = {
    r: { rest: new Quaternion(), side: "r", limits: WRIST_LIMITS, pole: this.elbowDown },
    l: { rest: new Quaternion(), side: "l", limits: WRIST_LIMITS, pole: this.elbowDown },
  };

  constructor(model: Model, character: string, costume = 0) {
    this.character = character;
    this.costume = costume;
    const body = clone(model.scene);
    body.traverse((object) => {
      if (!(object instanceof SkinnedMesh)) return;
      const both = armTriangles(object, ARM_BONE);
      const right = armTriangles(object, RIGHT_ARM_BONE);
      this.meshes.push({ mesh: object, both, right });
      this.disposables.push(both, right);
      object.geometry = both;
      // The arms are part of the camera. Their shadow would fall on the level in front of the player.
      object.castShadow = false;
      if (costume > 0) {
        const wear = (material: MeshLambertMaterial) => {
          const copy = copyMaterial(material);
          wearCostume(copy, character, costume);
          this.disposables.push(copy);
          return copy;
        };
        object.material = Array.isArray(object.material) ? object.material.map(wear) : wear(object.material);
      }
      // The bounding sphere comes from the bind pose, not from the IK pose.
      object.frustumCulled = false;
    });
    this.root.add(body);
    this.body = body;
    this.home.set(...(look.firstPerson.bodyOffset as [number, number, number]));
    this.home.y -= EYE_HEIGHT;
    this.root.position.copy(this.home);

    const clip = model.animations.find((item) => item.name === POSE_CLIP);
    if (!clip) throw new Error(`The character model has no clip "${POSE_CLIP}". See skills/make-character/rig.md.`);
    // The mixer applies the first frame once. Do not stop the action: a stop puts the bones back to the rest pose.
    const mixer = new AnimationMixer(body);
    mixer.clipAction(clip).play();
    mixer.update(0);

    this.right = armChain(body, "r");
    this.left = armChain(body, "l");
    this.upperHome = this.right.upper.position.clone();
    this.leftUpperHome = this.left.upper.position.clone();
    this.leftShoulderRest = this.left.clavicle.position.clone();
    this.socket = findBone(body, "weapon");
    // The fingers and the socket are children of the hand bones, so they take the scale too.
    this.right.hand.scale.setScalar(HAND_SCALE);
    this.left.hand.scale.setScalar(HAND_SCALE);
    const bones = new Set<Bone>([...(Object.values(this.right) as Bone[]), ...(Object.values(this.left) as Bone[])]);
    for (const hand of [this.right.hand, this.left.hand]) {
      hand.traverse((object) => {
        if ((object as Bone).isBone) bones.add(object as Bone);
      });
    }
    for (const bone of bones) this.pose.push({ bone, turn: bone.quaternion.clone() });
    const skeleton = this.meshes[0]?.mesh.skeleton;
    if (!skeleton) throw new Error("The character model has no skinned mesh.");
    this.elbowRest = { r: restTurn(skeleton, this.right.upper, this.right.lower), l: restTurn(skeleton, this.left.upper, this.left.lower) };
    for (const side of ["r", "l"] as const) this.wrist[side].rest.copy(wristRest(skeleton, side === "r" ? this.right : this.left));
  }

  /**
   * Puts the hands on the weapon. `weapon` is the weapon model (or the placeholder frame), with its origin at the
   * right-hand grip. `leftGrip` is the left-hand grip in the same space. `shift` moves the body with the view offset
   * of the weapon.
   */
  update(weapon: Object3D, leftGrip: Vector3, shift: Vector3, stance: Stance): void {
    this.root.position.copy(this.home).add(shift).add(stance.bodyShift);
    this.root.rotation.y = -stance.bodyTurn;
    if (stance.bothHands !== this.bothHands) {
      this.bothHands = stance.bothHands;
      this.chooseShape();
    }
    for (const { bone, turn: clipTurn } of this.pose) bone.quaternion.copy(clipTurn);
    this.right.upper.position.copy(this.upperHome);
    this.left.upper.position.copy(this.leftUpperHome);
    weapon.updateWorldMatrix(true, false);
    this.root.updateWorldMatrix(true, true);
    this.moveLeftShoulder(stance.leftShoulderShift);
    // "Down" in the view: the camera turns with the look, and the arms turn with it.
    this.elbowDown.direction.set(0, -1, 0).transformDirection(this.root.parent?.matrixWorld ?? this.root.matrixWorld);

    // The socket must match the weapon. The hand is the socket without its offset from the hand.
    // The hand scale makes that offset shorter, but it does not change the turn of the socket.
    // (Before 2026-12-17 the offset had no scale: each hand sat 8.7 mm behind its grip.)
    this.modelToSocket = stance.modelToSocket;
    socketWorld.multiplyMatrices(weapon.matrixWorld, this.modelToSocket);
    position.copy(this.socket.position).multiplyScalar(HAND_SCALE);
    handWorld.compose(position, this.socket.quaternion, ONE).invert().premultiply(socketWorld);
    handWorld.decompose(position, turn, scale);
    solveArm(this.right, position, turn, tuning.gun.twistShare, reach, this.wrist.r);
    if (this.onlyHand) this.straightWrist("r");
    turnFingers(this.body, this.socket, stance.triggerFinger);
    turnFingers(this.body, this.socket, stance.fingers, "_r");
    if (!stance.bothHands || (this.onlyHand && !this.leftHeld)) return;

    socketWorld.decompose(position, turn, scale);
    turn.multiply(stance.leftTurn);
    position.copy(leftGrip).applyMatrix4(weapon.matrixWorld);
    this.leftLimits = stance.leftWristLimits;
    solveArm(this.left, position, turn, tuning.gun.twistShare, reach, { ...this.wrist.l, limits: this.leftLimits });
    if (this.onlyHand) this.straightWrist("l");
    turnFingers(this.body, this.socket, stance.fingers, "_l");
  }

  /** Where the palm of the left hand is on a weapon, in the space of the weapon. */
  leftPalm(leftGrip: Vector3, stance: Stance): Vector3 {
    const handTurn = new Quaternion().setFromRotationMatrix(stance.modelToSocket).multiply(stance.leftTurn);
    // Between the wrist and the knuckles, as in `vr/emptyHand.ts`.
    const knuckle = findBone(this.body, "middle_01_l").position.clone().multiplyScalar(HAND_SCALE * 0.7);
    return knuckle.applyQuaternion(handTurn).add(leftGrip);
  }

  /**
   * Only the hand and the forearm show, and the arm IK reaches from a shoulder that is not where the real one is. So the
   * hand keeps its place, and the forearm starts where a straight wrist puts it. Then it swings to the real elbow.
   */
  private straightWrist(side: "r" | "l"): void {
    const { upper, lower, hand } = side === "r" ? this.right : this.left;
    const [wristRestTurn, elbowRest] = [this.wrist[side].rest, this.elbowRest[side]];
    hand.matrixWorld.decompose(position, turn, scale);
    // From the hand back to the shoulder, each bone in its rest turn. The upper arm goes along, else the sleeve tears.
    const lowerTurn = turn.clone().multiply(wristRestTurn.clone().invert());
    const upperTurn = lowerTurn.clone().multiply(elbowRest.clone().invert());
    position.sub(hand.position.clone().multiply(lower.getWorldScale(scale)).applyQuaternion(lowerTurn));
    position.sub(lower.position.clone().multiply(upper.getWorldScale(scale)).applyQuaternion(upperTurn));
    const parent = upper.parent!;
    upper.position.copy(parent.worldToLocal(position));
    upper.quaternion.copy(parent.getWorldQuaternion(turn).invert().multiply(upperTurn));
    lower.quaternion.copy(elbowRest);
    hand.quaternion.copy(wristRestTurn);
    if (this.head) hangForearm(upper, lower, hand, this.head, side === "r" ? 1 : -1);
    else upper.updateWorldMatrix(false, true);
  }

  /** The rest place of the left clavicle bone, plus `shift` in the space of the view root (camera space). */
  private moveLeftShoulder(shift: Vector3): void {
    const clavicle = this.left.clavicle;
    clavicle.position.copy(this.leftShoulderRest);
    if (shift.lengthSq() === 0 || !clavicle.parent) return;
    clavicle.updateWorldMatrix(true, false);
    const point = clavicle.getWorldPosition(new Vector3());
    const view = this.root.parent;
    if (view) view.worldToLocal(point);
    point.add(shift);
    if (view) view.localToWorld(point);
    clavicle.position.copy(clavicle.parent.worldToLocal(point));
    clavicle.updateWorldMatrix(false, true);
  }

  /**
   * The distance from each hand to its target, in meters, and the angle between the socket and the weapon, in radians.
   * Tests read it.
   */
  gripErrors(
    weapon: Object3D,
    leftGrip: Vector3,
  ): {
    right: number;
    left: number | null;
    rightTurn: number;
    rightWrist: Wrist & { excess: number };
    leftWrist: (Wrist & { excess: number }) | null;
  } {
    this.root.updateWorldMatrix(true, true);
    const socket = this.socket.getWorldPosition(new Vector3());
    const hand = this.left.hand.getWorldPosition(new Vector3());
    socketWorld.multiplyMatrices(weapon.matrixWorld, this.modelToSocket).decompose(position, turn, scale);
    return {
      right: socket.distanceTo(position),
      left: this.bothHands ? hand.distanceTo(leftGrip.clone().applyMatrix4(weapon.matrixWorld)) : null,
      rightTurn: this.socket.getWorldQuaternion(new Quaternion()).angleTo(turn),
      rightWrist: this.wristState("r"),
      leftWrist: this.bothHands ? this.wristState("l") : null,
    };
  }

  /**
   * What the camera sees of the arms. Joints are in camera space (x right, y up, -z forward), in meters.
   * `nearest` is the smallest depth of an arm vertex inside the view. `upperArm` counts the upper-arm vertices inside
   * the view: a sleeve that shows near the camera. Tests read it.
   */
  viewCheck(camera: PerspectiveCamera): {
    joints: Record<"l" | "r", { shoulder: number[]; elbow: number[]; wrist: number[]; fingers: number[] }>;
    nearest: number;
    upperArm: number;
  } {
    camera.updateWorldMatrix(true, false);
    this.root.updateWorldMatrix(true, true);
    const toCamera = camera.matrixWorld.clone().invert();
    const inCamera = (object: Object3D) => object.getWorldPosition(new Vector3()).applyMatrix4(toCamera).toArray();
    const joints = (chain: ArmChain) => ({
      shoulder: inCamera(chain.upper),
      elbow: inCamera(chain.lower),
      wrist: inCamera(chain.hand),
      fingers: new Vector3(0, 1, 0)
        .transformDirection(chain.hand.matrixWorld)
        .transformDirection(toCamera)
        .toArray(),
    });
    const tanY = Math.tan((camera.fov * Math.PI) / 360);
    const tanX = tanY * camera.aspect;
    let nearest = Infinity;
    let upperArm = 0;
    const point = new Vector3();
    for (const { mesh } of this.meshes) {
      const index = mesh.geometry.getIndex();
      if (!index) continue;
      const joints4 = mesh.geometry.getAttribute("skinIndex");
      const weights = mesh.geometry.getAttribute("skinWeight");
      const seen = new Set<number>();
      for (let i = 0; i < index.count; i += 1) seen.add(index.getX(i));
      for (const vertex of seen) {
        mesh.getVertexPosition(vertex, point);
        point.applyMatrix4(mesh.matrixWorld).applyMatrix4(toCamera);
        const depth = -point.z;
        if (depth <= 0 || Math.abs(point.x) > depth * tanX || Math.abs(point.y) > depth * tanY) continue;
        nearest = Math.min(nearest, depth);
        let best = 0;
        let bone = 0;
        for (let j = 0; j < 4; j += 1) {
          const weight = weights.getComponent(vertex, j);
          if (weight > best) [best, bone] = [weight, joints4.getComponent(vertex, j)];
        }
        if (mesh.skeleton.bones[bone]?.name.startsWith("upperarm_")) upperArm += 1;
      }
    }
    return { joints: { l: joints(this.left), r: joints(this.right) }, nearest, upperArm };
  }

  /**
   * How each hand touches the weapon, per bone of the hand, in millimeters: `gap` is the smallest distance of its
   * vertices to the weapon surface (negative: inside), `cut` is the deepest vertex inside the weapon, `inside` counts
   * the vertices more than 1 mm inside. A finger that holds the weapon has a gap near 0 and no cut.
   * Slow: only for tests.
   */
  contact(weapon: Object3D): Record<"l" | "r", Record<string, BoneContact>> {
    this.root.updateWorldMatrix(true, true);
    weapon.updateWorldMatrix(true, true);
    return handContact(
      this.meshes.map(({ mesh }) => mesh),
      weapon,
      this.bothHands ? ["l", "r"] : ["r"],
    );
  }

  /** The wrist angles of one hand and how many degrees they are past the limits. */
  private wristState(side: "l" | "r"): Wrist & { excess: number } {
    const wrist = wristPose((side === "r" ? this.right : this.left).hand, this.wrist[side].rest);
    return { ...wrist, excess: wristExcess(wrist, side, side === "l" ? this.leftLimits : WRIST_LIMITS) };
  }

  dispose(): void {
    this.root.removeFromParent();
    for (const item of this.disposables) item.dispose();
  }
}
