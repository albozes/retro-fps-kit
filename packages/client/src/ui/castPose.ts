import { Matrix4, Quaternion, Vector3 } from "three";
import type { Bone, Object3D, Skeleton, SkinnedMesh } from "three";
import tuning from "../data/animation.json" with { type: "json" };
import { solveArm, turnInWorld } from "../view/armIk.ts";
import type { ArmChain, WristFit } from "../view/armIk.ts";
import { findBone, wristRest } from "../view/handPose.ts";
import { bodyShape } from "../view/bodyShape.ts";
import type { BodyShape } from "../view/bodyShape.ts";
import type { PoseReport } from "../view/poseCheck.ts";
import type { CastHold } from "../view/characterView.ts";

/** How the cast page keeps the arms out of the body (cast.json `clearance`). */
export interface Clearance {
  /** Meters. A placed arm deeper than this inside the body moves out. */
  readonly depth: number;
  /** Meters. The largest move of a hand target. */
  readonly maxMove: number;
  /** Part of the depth that one step moves. */
  readonly share: number;
}

const DEGREES = Math.PI / 180;

/** Where one hand goes, in character space: meters out from the middle, up from the floor, forward. */
export interface HandPose {
  readonly at: readonly [number, number, number];
  /** Turn of the hand around the side axis, in degrees, from its idle turn. Negative points the fingers or the gun down. */
  readonly pitch: number;
  /** Turn of the hand around the up axis, in degrees. Positive turns it outward. */
  readonly yaw?: number;
  /**
   * Where the elbow points before the IK solves the arm, in character space: [out, down, back]. The IK keeps the
   * elbow on this side. Without it: down, a little back and out, like a relaxed arm.
   */
  readonly elbow?: readonly [number, number, number];
  /**
   * An empty hand states its turn in character space, [out, up, forward]: where the fingers point and where the palm
   * looks. `pitch` and `yaw` then do not count.
   */
  readonly fingers?: readonly [number, number, number];
  readonly palm?: readonly [number, number, number];
  /** Bend of each joint of an empty hand, in degrees: the index finger, the other fingers, the thumb. */
  readonly curl?: readonly [number, number, number];
}

const FINGERS = ["index", "middle", "ring", "pinky", "thumb"] as const;

const RELAXED_ELBOW = [0.15, 1, 0.35] as const;

/** A stance for the cast page: the idle clip with both hands placed by IK, a lean and a head turn. */
export interface CastPose {
  readonly name: string;
  /** Lean of the upper body, in degrees: forward (positive) and to the gun side (positive). */
  readonly lean: readonly [number, number];
  /** Turn of the head, in degrees: to the gun side (positive) and up (positive). */
  readonly head: readonly [number, number];
  readonly gunHand: HandPose;
  /**
   * A gesture of the free hand (on the hip, at the chest). Without it, the free arm keeps the game pose: it hangs
   * beside the hip for a one-hand weapon (`gun.freeArm`, checked against the body mesh).
   */
  readonly freeHand?: HandPose;
  /**
   * Swing of the hanging free arm toward the body, in degrees, from the game pose. The game arm hangs wide to stay
   * clear of the body in each walk frame. A figure that stands still can hang it closer. Only without `freeHand`.
   */
  readonly hangIn?: number;
  /**
   * The hold of a two-hand weapon: both hands on the weapon, as the calm hold of the game (`CharacterView.castHold`).
   * `pitch` turns the chest frame of the hold down (negative), `turn` adds to the weapon turn (nose up, nose left,
   * roll right). Without it: the calm pitch of animation.json. The hand places of the pose count for one-hand weapons only.
   */
  readonly low?: CastHold;
}

interface Rig {
  readonly right: ArmChain;
  readonly left: ArmChain;
  readonly spine: Object3D;
  readonly head: Object3D;
  /** +1 when the right side of the character is +x in its own space. */
  readonly sideSign: number;
  /** +1 when the character looks along +z in its own space. */
  readonly forwardSign: number;
  /** The local turns of the hands in the rest pose, for the wrist limits. */
  readonly wristRest: { readonly r: Quaternion; readonly l: Quaternion };
  readonly skeleton: Skeleton;
  /** The torso: the arm IK keeps the elbow and the forearm out of it. */
  readonly torso: BodyShape;
}

/** How strongly the arm IK keeps the elbow on the side of the pose (`elbow`), per radian squared, against a natural wrist. */
const ELBOW_WEIGHT = 0.3;

const axis = new Vector3();
const turn = new Quaternion();
const rootTurn = new Quaternion();
const handTurn = new Quaternion();
const target = new Vector3();

function bone(root: Object3D, name: string): Object3D {
  const found = root.getObjectByName(name);
  if (!found) throw new Error(`The character model has no bone "${name}". See skills/make-character/rig.md.`);
  return found;
}

function chain(root: Object3D, side: "l" | "r"): ArmChain {
  return {
    clavicle: bone(root, `clavicle_${side}`),
    upper: bone(root, `upperarm_${side}`),
    lower: bone(root, `lowerarm_${side}`),
    hand: bone(root, `hand_${side}`),
  };
}

/**
 * Poses one cast figure after the idle clip played. The clip keys every bone in each frame, so the turns
 * here do not add up over frames.
 */
export class CastPoser {
  private readonly rig: Rig;
  private readonly root: Object3D;
  /** Moves of the right and left hand targets, in the space of the root. `clear` finds them with the pose check. */
  private readonly moves = { r: new Vector3(), l: new Vector3() };
  /** The sides whose hand the last `apply` placed with IK. */
  private placed = { r: false, l: false };

  constructor(root: Object3D) {
    this.root = root;
    root.updateWorldMatrix(true, true);
    const local = (name: string) => root.worldToLocal(bone(root, name).getWorldPosition(new Vector3()));
    // The model decides its own axes: the right shoulder gives the side, the toes give the forward direction.
    const sideSign = Math.sign(local("upperarm_r").x - local("upperarm_l").x) || 1;
    const forwardSign = Math.sign(local("ball_l").z - local("foot_l").z) || -1;
    let skinned: SkinnedMesh | undefined;
    root.traverse((child) => {
      if (!skinned && (child as SkinnedMesh).isSkinnedMesh) skinned = child as SkinnedMesh;
    });
    if (!skinned) throw new Error("The character model has no skinned mesh. See skills/make-character/rig.md.");
    const right = chain(root, "r");
    const left = chain(root, "l");
    this.rig = {
      right,
      left,
      wristRest: { r: wristRest(skinned.skeleton, right), l: wristRest(skinned.skeleton, left) },
      skeleton: skinned.skeleton,
      torso: bodyShape(skinned),
      spine: bone(root, "spine_02"),
      head: bone(root, "Head"),
      sideSign,
      forwardSign,
    };
  }

  /**
   * `twoHands` is true for a weapon that the game holds with both hands. The character view then holds it in the cast
   * hold (`castHoldOf`), which leans the body and turns the head before the hold. This call then places nothing.
   */
  apply(pose: CastPose, twistShare: number, twoHands: boolean): void {
    if (twoHands) {
      // The lean and the head turn came before the hold (`castHoldOf`, `prepare`).
      this.placed = { r: false, l: false };
      return;
    }
    const { side, forward } = this.lean(pose);
    this.place(this.rig.right, pose.gunHand, "r", side, forward, twistShare, this.moves.r);
    const free = pose.freeHand;
    if (free) this.place(this.rig.left, free, "l", side, forward, twistShare, this.moves.l);
    else if (pose.hangIn) this.hangIn(this.rig.left, pose.hangIn);
    this.placed = { r: true, l: free !== undefined };
  }

  /**
   * The calm stance of a person without a weapon. The idle clip is a fighting stance: wide legs, a turned chest, a gun
   * hand. This turns the whole body toward the rest pose of the rig (feet under the hips, straight back). `share` 1 is
   * the rest pose, less keeps some of the breathing of the clip. Call it before `apply`.
   */
  calm(share: number): void {
    for (const [bone, rest] of this.restPose()) {
      const arm = /^(clavicle|upperarm|lowerarm|hand|index|middle|ring|pinky|thumb)_/.test(bone.name);
      bone.quaternion.slerp(rest.turn, arm ? 1 : share);
      if (bone.name === "pelvis") bone.position.lerp(rest.place, share);
    }
  }

  private rest: Map<Bone, { turn: Quaternion; place: Vector3 }> | undefined;

  /** The local rest pose of each bone, from the bind matrices of the skeleton. */
  private restPose(): Map<Bone, { turn: Quaternion; place: Vector3 }> {
    if (this.rest) return this.rest;
    this.rest = new Map();
    const { bones, boneInverses } = this.rig.skeleton;
    for (const [index, bone] of bones.entries()) {
      const parent = bones.indexOf(bone.parent as Bone);
      if (parent < 0) continue;
      const rest = { turn: new Quaternion(), place: new Vector3() };
      new Matrix4().copy(boneInverses[parent]!).multiply(boneInverses[index]!.clone().invert()).decompose(rest.place, rest.turn, new Vector3());
      this.rest.set(bone, rest);
    }
    return this.rest;
  }

  /** The world turn of an empty hand from the directions of its fingers and its palm. */
  private emptyHand(s: "l" | "r", fingers: Vector3, palm: Vector3): Quaternion {
    const at = (name: string) => findBone(this.root, `${name}_01_${s}`).position;
    const basis = (along: Vector3, face: Vector3) => {
      const x = along.clone().normalize();
      const z = new Vector3().crossVectors(x, face).normalize();
      return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, new Vector3().crossVectors(z, x), z));
    };
    // The knuckles give the palm. The side of the hand decides its sign.
    const face = new Vector3().crossVectors(at("middle"), at("index").clone().sub(at("pinky"))).multiplyScalar(s === "r" ? -1 : 1);
    return basis(fingers, palm).multiply(basis(at("middle"), face).invert());
  }

  /** Bends the fingers from the rest pose. Each finger joint turns around its own x axis. */
  private curl(s: "l" | "r", [index, others, thumb]: readonly [number, number, number]): void {
    const rest = this.restPose();
    for (const finger of FINGERS) {
      const degrees = finger === "index" ? index : finger === "thumb" ? thumb : others;
      for (const joint of ["01", "02", "03"]) {
        const bone = findBone(this.root, `${finger}_${joint}_${s}`);
        bone.quaternion.copy(rest.get(bone)!.turn).multiply(turn.setFromAxisAngle(axis.set(1, 0, 0), degrees * DEGREES));
      }
    }
  }

  /** Leans the upper body and turns the head of a pose. Returns the character axes in world space. */
  lean(pose: CastPose): { side: Vector3; forward: Vector3 } {
    const { rig, root } = this;
    root.updateWorldMatrix(true, true);
    root.getWorldQuaternion(rootTurn);
    // Character axes in world space.
    const side = new Vector3(rig.sideSign, 0, 0).applyQuaternion(rootTurn);
    const forward = new Vector3(0, 0, rig.forwardSign).applyQuaternion(rootTurn);
    const up = new Vector3(0, 1, 0);

    // A turn by +angle around (a x b) takes direction a toward direction b.
    this.turn(rig.spine, axis.crossVectors(up, forward), pose.lean[0] * DEGREES);
    this.turn(rig.spine, axis.crossVectors(up, side), pose.lean[1] * DEGREES);
    this.turn(rig.head, axis.crossVectors(forward, side), pose.head[0] * DEGREES);
    this.turn(rig.head, axis.crossVectors(forward, up), pose.head[1] * DEGREES);
    return { side, forward };
  }

  /**
   * One step out of the body, from a pose check of this figure after `apply` (view/poseProbe.ts checkFigure, world
   * space). Each placed arm that lies deeper than `clearance.depth` inside the body, or holds the body inside it,
   * moves its hand target along the push direction. Returns true when no placed arm is too deep.
   */
  clear(report: PoseReport, clearance: Clearance): boolean {
    let clear = true;
    const toRoot = this.root.getWorldQuaternion(new Quaternion()).invert();
    for (const s of ["r", "l"] as const) {
      if (!this.placed[s]) continue;
      const arm = new RegExp(`^(upperarm|forearm|hand)_${s}$`);
      let worst: { depth: number; push: Vector3 } | undefined;
      for (const p of report.penetrations) {
        const [inner, outer] = p.pair.split(" in ") as [string, string];
        // The arm lies inside the body: move it along the push. The body lies inside the arm: move the arm against it.
        const sign = arm.test(inner) && !/^(upperarm|forearm|hand)_/.test(outer) ? 1 : arm.test(outer) && !/^(upperarm|forearm|hand)_/.test(inner) ? -1 : 0;
        if (sign === 0 || p.maxDepth <= (worst?.depth ?? 0)) continue;
        worst = { depth: p.maxDepth, push: new Vector3(...p.push).multiplyScalar(sign) };
      }
      if (!worst || worst.depth <= clearance.depth) continue;
      clear = false;
      const move = this.moves[s].add(worst.push.applyQuaternion(toRoot).multiplyScalar(worst.depth * clearance.share + 0.005));
      if (move.length() > clearance.maxMove) move.setLength(clearance.maxMove);
    }
    return clear;
  }

  /** Swings a hanging arm toward the body: its upper arm turns down around the shoulder. The elbow and the wrist keep their bend. */
  private hangIn(arm: ArmChain, degrees: number): void {
    const shoulder = arm.upper.getWorldPosition(new Vector3());
    const now = arm.lower.getWorldPosition(new Vector3()).sub(shoulder).normalize();
    this.turn(arm.upper, axis.crossVectors(now, new Vector3(0, -1, 0)), degrees * DEGREES);
  }

  private turn(target: Object3D, around: Vector3, radians: number): void {
    if (radians === 0) return;
    turnInWorld(target, turn.setFromAxisAngle(around.normalize(), radians));
  }

  /**
   * Puts one hand at its place with arm IK. The IK turns the elbow around the shoulder-to-hand line to keep the wrist
   * inside the gun wrist limits of animation.json, and keeps the elbow near the side of the pose.
   */
  private place(arm: ArmChain, hand: HandPose, s: "l" | "r", side: Vector3, forward: Vector3, twistShare: number, move: Vector3): void {
    const outward = s === "r" ? 1 : -1;
    const [out, height, ahead] = hand.at;
    target
      .copy(side)
      .multiplyScalar(out * outward)
      .addScaledVector(forward, ahead)
      .add(new Vector3(0, height, 0).applyQuaternion(rootTurn))
      .add(move.clone().applyQuaternion(rootTurn))
      .add(this.root.getWorldPosition(new Vector3()));
    // Swing the elbow to its side first: the clip aims the gun, so its elbows point out and the IK would keep them there.
    const [elbowOut, elbowDown, elbowBack] = hand.elbow ?? RELAXED_ELBOW;
    const wanted = new Vector3()
      .addScaledVector(side, elbowOut * outward)
      .addScaledVector(forward, -elbowBack)
      .add(new Vector3(0, -elbowDown, 0))
      .normalize();
    const shoulder = arm.upper.getWorldPosition(new Vector3());
    const now = arm.lower.getWorldPosition(new Vector3()).sub(shoulder).normalize();
    arm.hand.getWorldQuaternion(handTurn);
    turnInWorld(arm.upper, turn.setFromUnitVectors(now, wanted));
    // Pitch takes the forward direction toward up (positive) or down (negative). Yaw takes it outward.
    handTurn.premultiply(turn.setFromAxisAngle(axis.crossVectors(forward, new Vector3(0, 1, 0)).normalize(), hand.pitch * DEGREES));
    if (hand.yaw) {
      const away = side.clone().multiplyScalar(outward);
      handTurn.premultiply(turn.setFromAxisAngle(axis.crossVectors(forward, away).normalize(), hand.yaw * DEGREES));
    }
    if (hand.fingers && hand.palm) {
      const world = ([x, y, z]: readonly [number, number, number]) => new Vector3().addScaledVector(side, x * outward).addScaledVector(forward, z).add(new Vector3(0, y, 0));
      handTurn.copy(this.emptyHand(s, world(hand.fingers), world(hand.palm)));
    }
    if (hand.curl) this.curl(s, hand.curl);
    const wrist: WristFit = {
      rest: this.rig.wristRest[s],
      side: s,
      limits: tuning.gun.wristLimits,
      pole: { direction: wanted, weight: ELBOW_WEIGHT },
      elbowStart: wanted,
      body: { shape: this.rig.torso, radius: this.rig.torso.forearm[s], weight: tuning.gun.armClearance.weight },
    };
    solveArm(arm, target, handTurn, twistShare, undefined, wrist);
  }
}

interface HandEntry {
  readonly at: readonly number[];
  /** Only an empty hand with `fingers` can leave it out. */
  readonly pitch?: number;
  readonly yaw?: number;
  readonly elbow?: readonly number[];
  readonly fingers?: readonly number[];
  readonly palm?: readonly number[];
  readonly curl?: readonly number[];
}

interface PoseEntry {
  readonly name: string;
  readonly lean: readonly number[];
  readonly head: readonly number[];
  readonly gunHand: HandEntry;
  readonly freeHand?: HandEntry;
  readonly hangIn?: number;
  readonly low?: { readonly pitchDegrees: number; readonly turnDegrees?: readonly number[] };
}

function pair(values: readonly number[], what: string): readonly [number, number] {
  if (values.length !== 2) throw new Error(`cast.json: ${what} needs 2 numbers.`);
  return [values[0]!, values[1]!];
}

function triple(values: readonly number[], what: string): readonly [number, number, number] {
  if (values.length !== 3) throw new Error(`cast.json: ${what} needs 3 numbers.`);
  return [values[0]!, values[1]!, values[2]!];
}

function hand(entry: HandEntry, what: string): HandPose {
  if (entry.fingers ? !entry.palm : entry.pitch === undefined) throw new Error(`cast.json: ${what} needs "pitch", or "fingers" and "palm".`);
  const optional = (key: "elbow" | "fingers" | "palm" | "curl") => (entry[key] === undefined ? undefined : triple(entry[key], `${what}.${key}`));
  return {
    at: triple(entry.at, `${what}.at`),
    pitch: entry.pitch ?? 0,
    yaw: entry.yaw,
    elbow: optional("elbow"),
    fingers: optional("fingers"),
    palm: optional("palm"),
    curl: optional("curl"),
  };
}

/** Reads the poses of `cast.json`. A pose with a wrong number of values stops with an error. */
export function readPoses(entries: readonly PoseEntry[]): CastPose[] {
  return entries.map((entry) => ({
    name: entry.name,
    lean: pair(entry.lean, `${entry.name}.lean`),
    head: pair(entry.head, `${entry.name}.head`),
    gunHand: hand(entry.gunHand, `${entry.name}.gunHand`),
    freeHand: entry.freeHand === undefined ? undefined : hand(entry.freeHand, `${entry.name}.freeHand`),
    hangIn: entry.hangIn,
    low: entry.low === undefined ? undefined : { pitchDegrees: entry.low.pitchDegrees, turnDegrees: entry.low.turnDegrees === undefined ? undefined : triple(entry.low.turnDegrees, `${entry.name}.low.turnDegrees`) },
  }));
}

/**
 * The cast hold of a pose for a two-hand weapon (`CharacterView.castHold`). Without `low`: the calm pitch. The poser
 * leans the body before the hold, so the weapon and the arms stay clear of the hips.
 */
export function castHoldOf(pose: CastPose, calmPitchDegrees: number, poser: CastPoser): CastHold {
  return { ...(pose.low ?? { pitchDegrees: calmPitchDegrees }), ownAngles: pose.low !== undefined, prepare: () => poser.lean(pose) };
}
