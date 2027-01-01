import {
  CustomBlending,
  AdditiveAnimationBlendMode,
  AnimationMixer,
  AnimationUtils,
  BoxGeometry,
  Color,
  Euler,
  Group,
  LoopOnce,
  LoopRepeat,
  Mesh,
  MeshLambertMaterial,
  Object3D,
  Quaternion,
  SkinnedMesh,
  Vector3,
} from "three";
import type { AnimationAction, Bone } from "three";
import { clone } from "three/addons/utils/SkeletonUtils.js";
import { TICK_SECONDS, approach, getCharacter, getWeapon, hash01, isEmptyHands, reloadTicksOf } from "@kit/sim";
import type { BodyAct, Defeat, HitZone, RemotePlayer } from "@kit/sim";
import tuning from "../data/animation.json" with { type: "json" };
import feedback from "@game/data/view/feedback.json" with { type: "json" };
import look from "@game/data/view/look.json" with { type: "json" };
import type { FingerTurn } from "./firstPersonArms.ts";
import { solveArm } from "./armIk.ts";
import type { ArmChain, WristFit } from "./armIk.ts";
import { heldModel, isTool, plainTool } from "./plainTool.ts";
import { armChain, turnBoneInRoot, turnFingers, wristRest } from "./handPose.ts";
import { bodyShape } from "./bodyShape.ts";
import { aimHand, applyGrip, calmHand, CHEST_BONE, holdData, holdErrors, holdTwoHands, holdWristFit, placeLeftHand, placeRightHand } from "./twoHandHold.ts";
import type { HoldData, HoldRig } from "./twoHandHold.ts";
import { CalmLook } from "./calmLook.ts";
import { AnimationPicker } from "./characterAnimation.ts";
import type { BaseClip, Choice } from "./characterAnimation.ts";
import { poseBail, rollBody } from "./bail.ts";
import type { BailPose } from "./bail.ts";
import { DAZED_BONES, poseDazed } from "./dazed.ts";
import { createMaterial } from "./materials.ts";
import { tintClothes, wearCostume } from "./costume.ts";
import { guardLook } from "./variety.ts";
import { copyMaterial } from "./materials.ts";
import type { Model } from "./models.ts";
import { rig } from "./rig.ts";
import type { ClipName } from "./rig.ts";
import { showLoad } from "./weaponModel.ts";
import type { WeaponModels } from "./weaponModel.ts";
import { gripNode } from "./socketFit.ts";
import { torsoPoints, wear } from "./torsoPoints.ts";
import type { CarriedThing } from "../module.ts";

const X_AXIS = new Vector3(1, 0, 0);
const Y_AXIS = new Vector3(0, 1, 0);
const gripPosition = new Vector3();
const gripTurn = new Quaternion();
const clipTurns = [new Quaternion(), new Quaternion(), new Quaternion(), new Quaternion()];

/**
 * Debug launch flag `tpHold=<base64url JSON>`: a third-person hold (as `look.thirdPerson.holds.<weapon>`) for each
 * two-hand weapon, so a test shows hold options of tools/grip/thirdPerson.ts without a new build.
 */
const DEBUG_HOLD: HoldData | undefined = (() => {
  const value = new URLSearchParams(globalThis.location?.search ?? "").get("tpHold");
  return value ? (JSON.parse(atob(value.replace(/-/g, "+").replace(/_/g, "/"))) as HoldData) : undefined;
})();
const reach = { arm: tuning.gun.reach.arm, clavicle: (tuning.gun.reach.clavicleDegrees * Math.PI) / 180 };
/** The placeholder grip of the left hand, in socket space. The turn applies to all weapons. */
const leftGrip = {
  position: new Vector3(...(tuning.gun.grips.l.position as [number, number, number])),
  rotation: new Quaternion(...(tuning.gun.grips.l.rotation as [number, number, number, number])).normalize(),
};

/**
 * The free left arm of a one-hand weapon (`gun.freeArm` in animation.json). The clavicle goes to its rest turn,
 * the arm hangs `downDegrees` from the T-pose, swings `forwardDegrees` minus `legSwing` times the swing of the
 * left thigh, the elbow bends `elbowDegrees` forward and the wrist stays straight. The turns follow the torso.
 */
const freeArm = tuning.gun.freeArm;
const DEG = Math.PI / 180;
const Z_AXIS = new Vector3(0, 0, 1);
const armDown = new Quaternion();
const armTurn = new Quaternion();
const torsoTurn = new Quaternion();
const upperTarget = new Quaternion();
const lowerTarget = new Quaternion();
const handTarget = new Quaternion();
const parentTurn = new Quaternion();
const thighPoint = new Vector3();
const calfPoint = new Vector3();

/** The forward turn of a leg direction in a side view (model space: y up, -z forward), in radians. */
function legPitch(direction: Vector3): number {
  return Math.atan2(-direction.z, -direction.y);
}

const calm = tuning.calm;
/** The cast hold (`CharacterView.castHold`): degrees. `turnDegrees` adds to the weapon turn of the hold: nose up, nose left, roll right. */
export interface CastHold {
  readonly pitchDegrees: number;
  readonly turnDegrees?: readonly number[];
  /** The pose gives its own hold angles (`low` in cast.json). Then the calm shift of the weapon (`calmShift`) does not apply. */
  readonly ownAngles?: boolean;
  /** Runs after the clip and before the hold: the cast leans the body here, so the hold follows the leaned chest. */
  readonly prepare?: () => void;
}
const NO_GLANCE = { yaw: 0, pitch: 0 };
/** The weapon turn of the one-hand calm hold: nose down and a little out to the right. */
const CALM_ONE_HAND_TURN = [-calm.oneHand.noseDownDegrees, -calm.oneHand.outDegrees, 0];

/** The weapon origin in socket space. The hand closes around a grip left of the socket bone. */
const socketOffset = new Vector3(...(tuning.gun.socketOffset as [number, number, number]));

/** Model space (x right, y up, -z forward) to socket space (x right, y forward, z up), with the socket offset. */
function toSocket(point: Vector3): Vector3 {
  return new Vector3(point.x, -point.z, point.y).add(socketOffset);
}

/** The skinned mesh of a character model. Its space is the model space of the rest turns. */
function skinnedMesh(body: Object3D): SkinnedMesh {
  let skinned: SkinnedMesh | undefined;
  body.traverse((object) => {
    if (!skinned && object instanceof SkinnedMesh) skinned = object;
  });
  if (!skinned) throw new Error("The character model has no skinned mesh. See skills/make-character/rig.md.");
  return skinned;
}

/** The rest turns and points of bones, in the space of the skinned mesh, from its bind matrices. */
function restPose(skinned: SkinnedMesh, names: readonly string[]): { turns: Quaternion[]; points: Vector3[] } {
  const { bones, boneInverses } = skinned.skeleton;
  const turns: Quaternion[] = [];
  const points: Vector3[] = [];
  const scale = new Vector3();
  for (const name of names) {
    const index = bones.findIndex((bone) => bone.name === name);
    if (index < 0) throw new Error(`The character model has no bone "${name}". See skills/make-character/rig.md.`);
    const turn = new Quaternion();
    const point = new Vector3();
    boneInverses[index]!.clone().invert().decompose(point, turn, scale);
    turns.push(turn);
    points.push(point);
  }
  return { turns, points };
}

function findBone(root: Object3D, name: string): Bone {
  const bone = root.getObjectByName(name);
  if (!bone || !(bone as Bone).isBone) throw new Error(`The character model has no bone "${name}". See skills/make-character/rig.md.`);
  return bone as Bone;
}

/** A character model on the shared rig. It plays the clips of `skills/make-character/rig.md`. */
export class CharacterView {
  readonly root = new Group();
  /** The character id that this view shows (GameView). */
  character: string | undefined;
  /** A thing of a module in both hands, in place of the weapon (`ViewPart.carries`). */
  carries: ((player: RemotePlayer) => CarriedThing | undefined) | undefined;
  /** Takes off the thing of a module on the back (`CarriedThing.back`). */
  private undress: (() => void) | undefined;
  /** The costume color that this view shows (GameView). */
  costume = 0;
  private readonly mixer: AnimationMixer;
  private readonly actions = new Map<ClipName, AnimationAction>();
  private readonly picker: AnimationPicker;
  private readonly materials: MeshLambertMaterial[] = [];
  private readonly aimBones: { bone: Bone; part: number }[];
  private readonly spineBones: { bone: Bone; part: number }[];
  private readonly pelvis: Bone;
  private readonly leftArm: ArmChain;
  private readonly socket: Object3D;
  /** The bones of a two-hand hold (`twoHandHold.ts`). */
  private readonly holdRig: HoldRig;
  /** The arm and finger bones that a two-hand hold turns, with their clip turns for the fade. */
  /** `clip`: a pose to blend from. `before`: the pose before the two-hand hold of this frame (`holdWeapon`). */
  private readonly holdBones: { bone: Bone; clip: Quaternion; before: Quaternion }[] = [];
  /** The third-person hold of the weapon, or `undefined`: then the right arm keeps the clip pose. */
  private holdData: HoldData | undefined;
  private pitch = 0;
  /** The material of a weapon or tool without a model. */
  private readonly plainMaterial: MeshLambertMaterial;
  /** The placeholder boxes. */
  private readonly gun = new Group();
  /** Holds the weapon model. It turns model space into socket space. */
  private readonly held = new Group();
  private readonly weaponModels: WeaponModels;
  /** The pose of a beaten person who leaves his place (`ViewPart.leave`). */
  private readonly leave: (act: BodyAct | undefined) => BailPose | undefined;
  /** True while the placeholder boxes stand for a weapon without a model, or before the first model loads. */
  private placeholder = true;
  /** A person without a weapon (people.ts). */
  unarmed = false;
  /** The weapon id of the model that shows now. */
  private shown: string | undefined;
  /** In socket space. */
  private readonly gripPoint = leftGrip.position.clone();
  /** The left grip of the weapon model in model space, for a hold without `leftHand`. */
  private readonly gripModel = new Vector3();
  private readonly muzzlePoint = new Vector3(...(tuning.gun.muzzle as [number, number, number]));
  /** The muzzle as an object in the space of the weapon model (-z along the barrel). The muzzle flash grows from it. */
  private readonly muzzleAnchor = new Object3D();
  private readonly disposables: { dispose(): void }[] = [];
  private base: BaseClip | ClipName | undefined;
  private flashTime = 0;
  /** How an enemy of this character ends (`defeat` in characters.json). */
  private readonly defeat: Defeat;
  /** A guard who faints sits down (true) or falls flat on his back. The seed decides. */
  private readonly sitsDown: boolean;
  /** Seconds since the character went down, or undefined while it stands. */
  private downSeconds: number | undefined;
  /** The place of the pelvis in the clip. The sit-down moves the pelvis, and three.js writes only values that change. */
  private readonly pelvisClip = new Vector3();
  /** How much the left hand holds its target (the grip, or the free-hand point), from 0 (clip pose) to 1. */
  private hold = 1;
  /** True for a weapon that two hands hold (weapon data `hands`). Otherwise the left arm hangs free. */
  private twoHands = true;
  /** The skinned mesh. The free-arm turns are in its space. */
  private readonly skinned: SkinnedMesh;
  private readonly leftThigh: Bone;
  private readonly leftCalf: Bone;
  /** Rest turns in model space: clavicle, upper arm, lower arm, hand (left). */
  private readonly armRest: Quaternion[];
  /** The rest turn of the left clavicle relative to its parent. */
  private readonly clavicleRestLocal: Quaternion;
  /** The forward turn of the left thigh in the rest pose, in radians. */
  private readonly thighRestPitch: number;
  private legTurn = 0;
  /** The clip speed of this character (`variation.rate`). */
  private readonly rateScale: number;
  /** Where a looping clip starts, as a share of its length (0 to 1). */
  private readonly phase: number;
  /** Fixed small turns of some bones (`variation.boneDegrees`). */
  private readonly boneOffsets: { bone: Bone; turn: Quaternion }[] = [];
  /**
   * The bones that get a turn after the mixer, with their clip pose. three.js writes a bone only when its clip value
   * changes, so a bone that holds still in a clip keeps the turn of the last frame. Each frame starts from the clip
   * pose again, so the turns do not add up (the guards spun around their hips in idle).
   */
  private readonly posed: { bone: Bone; clip: Quaternion }[] = [];
  // A blend from the pose `from` to the current turn of a bone uses `bone.quaternion.slerp(from, 1 - share)`.
  // `slerpQuaternions(from, bone.quaternion, share)` copies `from` first and so always gives `from`.
  /** How calm the character looks, from 0 (weapon up) to 1 (weapon low, looks around). See `calm` in animation.json. */
  private calmness = 0;
  /**
   * The hold of the cast page (ui/castView.ts). With it, a two-hand weapon stays in the calm hold (both hands on the
   * weapon, as in the game) with this pitch of the chest frame and this turn added to the weapon, and the head does not
   * glance around. A one-hand weapon ignores it.
   */
  castHold: CastHold | undefined;
  private readonly calmLook: CalmLook;
  private readonly neck: Bone;
  private readonly head: Bone;
  /** The size of the head (`variety` in look.json). A clip can write the scale of a bone, so it is set in each frame. */
  private readonly headSize: number;
  private readonly calmSocket: readonly number[];
  private readonly aimSocket: readonly number[] | undefined;

  /**
   * `seed` (the player id) gives the character its own small variation of timing and posture, so a group of
   * guards does not move in sync. Without a seed, the character has no variation (menu cast, tests).
   * `clothTint` multiplies the color of the clothes (see `clothTint` in look.json). `costume`: the costume color of a
   * player in a room (`costume.ts`), with the character that wears it.
   */
  constructor(model: Model, weaponModels: WeaponModels, seed?: number, clothTint?: string, costume?: { readonly character: string; readonly costume: number }, leave: (act: BodyAct) => BailPose | undefined = () => undefined) {
    this.weaponModels = weaponModels;
    this.leave = (act) => act && leave(act);
    const body = clone(model.scene);
    this.root.add(body);
    const variety = costume?.costume === 0 && seed !== undefined ? guardLook(costume.character, seed) : undefined;
    this.headSize = variety?.head ?? 1;
    this.calmSocket = calmHand(costume?.character);
    this.aimSocket = aimHand(costume?.character);
    body.updateMatrixWorld(true);
    const at = (name: string) => findBone(body, name).getWorldPosition(new Vector3());
    const build = { hips: at("pelvis").y, neck: at("neck_01").y, shoulder: Math.abs(at("upperarm_l").x) };
    body.traverse((object) => {
      if (!(object instanceof Mesh)) return;
      // Each character gets its own materials for the hit flash.
      const own = (material: MeshLambertMaterial) => {
        const copy = copyMaterial(material);
        if (variety) variety.paint(copy, build);
        else if (clothTint !== undefined) tintClothes(copy, new Color(clothTint));
        if (costume) wearCostume(copy, costume.character, costume.costume);
        this.materials.push(copy);
        this.disposables.push(copy);
        return copy;
      };
      object.material = Array.isArray(object.material) ? object.material.map(own) : own(object.material);
    });

    this.mixer = new AnimationMixer(body);
    for (const info of rig.clips) {
      const source = model.animations.find((clip) => clip.name === info.name);
      if (!source) throw new Error(`The character model has no clip "${info.name}". See skills/make-character/rig.md.`);
      const overlay = info.layer === "overlay";
      // An overlay adds its change from the first frame to the base clip.
      const clip = overlay ? AnimationUtils.makeClipAdditive(source.clone()) : source;
      const action = this.mixer.clipAction(clip);
      if (overlay) action.blendMode = AdditiveAnimationBlendMode;
      action.setLoop(info.loop ? LoopRepeat : LoopOnce, Infinity);
      action.clampWhenFinished = !info.loop && !overlay;
      this.actions.set(info.name as ClipName, action);
    }

    const { variation } = tuning;
    const roll = (n: number) => (seed === undefined ? 0.5 : hash01(seed, n));
    this.rateScale = 1 + (roll(1) * 2 - 1) * variation.rate;
    this.phase = seed === undefined ? 0 : roll(2);
    if (seed !== undefined) {
      Object.entries(variation.boneDegrees).forEach(([name, degrees], i) => {
        const angle = (n: number) => (roll(10 + i * 3 + n) * 2 - 1) * degrees * DEG;
        const turn = new Quaternion().setFromEuler(new Euler(angle(0), angle(1), angle(2)));
        this.boneOffsets.push({ bone: findBone(body, name), turn });
      });
    }

    this.aimBones = Object.entries(tuning.aimPitchParts).map(([name, part]) => ({ bone: findBone(body, name), part }));
    this.spineBones = Object.entries(tuning.legTurn.spineParts).map(([name, part]) => ({ bone: findBone(body, name), part }));
    this.pelvis = findBone(body, "pelvis");
    this.pelvisClip.copy(this.pelvis.position);
    this.defeat = (costume && getCharacter(costume.character).defeat) ?? {};
    // This blending draws the same picture as the normal one. It gives the shader an alpha from the start, so no new
    // shader compiles (and the picture does not stop) when the body starts to fade.
    if (this.defeat.fade) for (const material of this.materials) material.blending = CustomBlending;
    this.sitsDown = this.defeat.pose === "faint" && seed !== undefined && hash01(seed, 47) < tuning.dazed.sitShare;
    this.neck = findBone(body, "neck_01");
    this.head = findBone(body, "Head");
    this.calmLook = new CalmLook(seed ?? 0);
    this.leftArm = armChain(body, "l");
    const rightArm = armChain(body, "r");
    this.leftThigh = findBone(body, "thigh_l");
    this.leftCalf = findBone(body, "calf_l");
    this.skinned = skinnedMesh(body);
    const rest = restPose(this.skinned, ["clavicle_l", "upperarm_l", "lowerarm_l", "hand_l", "thigh_l", "calf_l", "foot_l"]);
    this.picker = new AnimationPicker((rest.points[4]!.y - rest.points[6]!.y) / tuning.clipLegMeters);
    this.armRest = rest.turns.slice(0, 4);
    // Before the mixer runs, the bones hold the rest pose of the model.
    this.clavicleRestLocal = this.leftArm.clavicle.quaternion.clone();
    this.thighRestPitch = legPitch(rest.points[5]!.clone().sub(rest.points[4]!).normalize());
    const turned = new Set<Bone>([
      ...this.boneOffsets.map(({ bone }) => bone),
      ...this.aimBones.map(({ bone }) => bone),
      ...this.spineBones.map(({ bone }) => bone),
      this.pelvis,
      this.neck,
      this.head,
      ...Object.values(this.leftArm),
    ]);
    // A two-hand hold turns both arms and the fingers. Each frame starts from the clip pose.
    for (const chain of [rightArm, this.leftArm]) {
      for (const bone of [chain.clavicle, chain.upper, chain.lower] as Bone[]) this.holdBones.push({ bone, clip: new Quaternion(), before: new Quaternion() });
      chain.hand.traverse((object) => {
        if ((object as Bone).isBone) this.holdBones.push({ bone: object as Bone, clip: new Quaternion(), before: new Quaternion() });
      });
    }
    for (const { bone } of this.holdBones) turned.add(bone);
    for (const name of DAZED_BONES) turned.add(findBone(body, name));
    for (const bone of turned) this.posed.push({ bone, clip: bone.quaternion.clone() });
    // The weapon socket is the right-hand grip. The weapon parts are in its space: x right, y forward, z up.
    this.socket = gripNode(findBone(body, "weapon"));
    const torso = bodyShape(this.skinned);
    const wristFit = (side: "l" | "r", chain: ArmChain): WristFit => holdWristFit(side, wristRest(this.skinned.skeleton, chain), torso);
    this.holdRig = {
      root: this.root,
      body,
      chest: findBone(body, CHEST_BONE),
      right: rightArm,
      left: this.leftArm,
      socket: this.socket,
      weapon: this.held,
      wrist: { r: wristFit("r", rightArm), l: wristFit("l", this.leftArm) },
      torso,
    };
    const material = createMaterial({ color: look.weaponColor });
    this.plainMaterial = material;
    this.disposables.push(material);
    for (const part of tuning.gun.parts) {
      const geometry = new BoxGeometry(...(part.size as [number, number, number]));
      this.disposables.push(geometry);
      const mesh = new Mesh(geometry, material);
      mesh.castShadow = true;
      mesh.position.set(...(part.offset as [number, number, number]));
      this.gun.add(mesh);
    }
    this.held.rotation.x = Math.PI / 2;
    this.held.position.copy(socketOffset);
    this.socket.add(this.gun, this.held);
    this.placeMuzzleAnchor(undefined);
    // Last, because all measures above are those of the model.
    if (variety) body.scale.setScalar(variety.height);
  }

  /** Puts the muzzle object at the muzzle of a weapon model, or of the placeholder. */
  private placeMuzzleAnchor(modelMuzzle: Vector3 | undefined): void {
    // Socket space (x, y forward, z up) to model space (x, y up, -z forward).
    const [x, y, z] = tuning.gun.muzzle as [number, number, number];
    if (modelMuzzle) this.muzzleAnchor.position.copy(modelMuzzle);
    else this.muzzleAnchor.position.set(x, z, -y);
    this.held.add(this.muzzleAnchor);
  }

  /** The weapon id of the model that shows now, with `:<skin>` for a texture variant and without the tint of the group. Tests read it. */
  get weapon(): string | undefined {
    return this.shown?.split("~")[0];
  }

  /** Puts the thing of a module in the hands. Its hold gives both grips. */
  private showThing({ object, back }: CarriedThing): void {
    if (this.shown === object.uuid) return;
    this.shown = object.uuid;
    this.undress?.();
    const chest = this.holdRig.chest as Bone;
    this.undress = back && wear(this.skinned, chest, back(torsoPoints(this.skinned, chest)));
    this.held.clear();
    this.placeholder = false;
    this.held.add(object);
    this.placeMuzzleAnchor(undefined);
  }

  /** Puts the model of a weapon in the right hand. While the model loads, the old picture stays. */
  private showWeapon(weapon: string, character: string): void {
    const found = this.weaponModels(weapon, character);
    if (found === undefined) return;
    const key = found?.key ?? weapon;
    if (key === this.shown) return;
    this.shown = key;
    this.undress?.();
    this.undress = undefined;
    this.held.clear();
    this.placeholder = found === null && !isTool(weapon) && !isEmptyHands(weapon);
    if (found === null) {
      this.gripPoint.copy(leftGrip.position);
      // Socket space to model space: the inverse of `toSocket`.
      const { x, y, z } = leftGrip.position.clone().sub(socketOffset);
      this.gripModel.set(x, z, -y);
      this.muzzlePoint.set(...(tuning.gun.muzzle as [number, number, number]));
      if (isTool(weapon)) this.held.add(plainTool(this.plainMaterial));
      this.placeMuzzleAnchor(undefined);
      return;
    }
    this.held.add(heldModel(weapon, found.model.scene.clone()));
    this.gripPoint.copy(toSocket(found.leftGrip));
    this.gripModel.copy(found.leftGrip);
    this.muzzlePoint.copy(toSocket(found.muzzle));
    this.placeMuzzleAnchor(found.muzzle);
  }

  /** The position of a bone in character space (origin between the feet). Tests read it. */
  bonePosition(name: string): [number, number, number] {
    this.root.updateWorldMatrix(true, true);
    const point = findBone(this.root, name).getWorldPosition(new Vector3());
    return this.root.worldToLocal(point).toArray();
  }

  /** The leg turn from the view direction, in radians. Tests read it. */
  get legYaw(): number {
    return this.legTurn;
  }

  /** How calm the character looks, from 0 (weapon up) to 1 (weapon low). Tests read it. */
  get calm(): number {
    return this.calmness;
  }

  /** The head of a beaten person, for an effect of a game: its place, the seconds since the last hit, and an own start angle. Undefined for a character that stands. */
  downHead(): { readonly at: Vector3; readonly seconds: number; readonly phase: number } | undefined {
    if (this.downSeconds === undefined) return undefined;
    return { at: this.head.getWorldPosition(new Vector3()), seconds: this.downSeconds, phase: this.phase };
  }

  /** The base clip that plays now. Tests read it. */
  get clip(): BaseClip | ClipName | undefined {
    return this.base;
  }

  /** The time of the base clip that plays now, in seconds. Tests read it. */
  get clipTime(): number {
    return this.base ? this.action(this.base).time : 0;
  }

  private action(name: ClipName): AnimationAction {
    return this.actions.get(name)!;
  }

  /** A shot hit this character. `flash`: the color flash tells the shooter about the hit. A film camera does not need it. */
  react(zone: HitZone, flash = true): void {
    this.picker.hit(zone);
    if (flash) this.flashTime = feedback.flashSeconds;
  }

  /** This character fired a shot. */
  fire(): void {
    this.picker.fire();
  }

  /** The muzzle as an object: -z points along the barrel. */
  muzzleObject(): Object3D {
    return this.muzzleAnchor;
  }

  muzzle(): Vector3 {
    this.root.updateWorldMatrix(true, true);
    // The muzzle anchor sits in the weapon holder, so it follows the grip of a two-hand hold.
    return this.muzzleAnchor.getWorldPosition(new Vector3());
  }

  /** The right-hand weapon socket in the world: the right grip. Review shots look at it. */
  hand(): Vector3 {
    this.root.updateWorldMatrix(true, true);
    return this.socket.getWorldPosition(new Vector3());
  }

  /** The distance from the left hand to the weapon grip, in meters, or null for a one-hand weapon. Tests read it. */
  gripError(): number | null {
    if (!this.twoHands) return null;
    if (this.holdData) return holdErrors(this.holdRig, this.pitch, this.holdData, this.gripModel, leftGrip.rotation).left;
    this.root.updateWorldMatrix(true, true);
    this.leftGripTarget();
    return this.leftArm.hand.getWorldPosition(new Vector3()).distanceTo(gripPosition);
  }

  /** Puts the left-hand grip of the weapon into gripPosition and gripTurn (world space). */
  private leftGripTarget(): void {
    gripPosition.copy(this.gripPoint).applyMatrix4(this.socket.matrixWorld);
    this.socket.getWorldQuaternion(gripTurn).multiply(leftGrip.rotation);
  }

  private play(base: BaseClip | ClipName, rate: number, at?: Choice["at"]): void {
    const action = this.action(base);
    action.timeScale = at ? 0 : rate * this.rateScale;
    if (at) {
      const duration = action.getClip().duration;
      action.time = "share" in at ? at.share * duration : Math.min(duration, at.seconds);
    }
    if (base === this.base) return;
    const old = this.base ? this.action(this.base) : undefined;
    action.reset().play();
    // A looping clip starts at the own phase of this character, so a group does not move in sync.
    if (action.loop === LoopRepeat && !at) action.time = this.phase * action.getClip().duration;
    if (at) action.time = "share" in at ? at.share * action.getClip().duration : Math.min(action.getClip().duration, at.seconds);
    if (old) action.crossFadeFrom(old, tuning.fadeSeconds, false);
    this.base = base;
  }

  private start(name: ClipName, player: RemotePlayer): void {
    const action = this.action(name);
    // The reload clip fits the reload time of the weapon.
    action.timeScale = name === "reload" ? action.getClip().duration / (reloadTicksOf(player) * TICK_SECONDS) : 1;
    action.reset().play();
  }

  /** Turns a bone around an axis of the character, given in character space. */
  private turnBone(bone: Bone, axis: Vector3, angle: number): void {
    turnBoneInRoot(this.root, bone, axis, angle);
  }

  /** Turns the hips to the direction of motion. The spine turns back, so the upper body keeps the view direction. */
  private turnLegs(legYaw: number): void {
    if (Math.abs(legYaw) < 1e-4) return;
    this.root.updateWorldMatrix(true, true);
    this.turnBone(this.pelvis, Y_AXIS, legYaw);
    for (const { bone, part } of this.spineBones) this.turnBone(bone, Y_AXIS, -legYaw * part);
  }

  /**
   * Two-hand weapon: puts the left hand on the weapon grip with arm IK. One-hand weapon: poses the free arm.
   * `hold` blends from the clip pose (0) to this pose (1). `calm`: the calm pose replaces the two-hand hold completely
   * when the hands hold the weapon, so the expensive arm search of the aim hold does not run.
   */
  private holdWeapon(calm: boolean): void {
    if (this.hold <= 0) return;
    if (this.twoHands && this.holdData) {
      for (const item of this.holdBones) {
        item.clip.copy(item.bone.quaternion);
        item.before.copy(item.bone.quaternion);
      }
      if (calm && this.hold >= 1) return;
      holdTwoHands(this.holdRig, this.pitch, this.holdData, this.gripModel, leftGrip.rotation);
      if (this.hold < 1) for (const { bone, clip } of this.holdBones) bone.quaternion.slerp(clip, 1 - this.hold);
      return;
    }
    const { clavicle, upper, lower, hand } = this.leftArm;
    const bones = [clavicle, upper, lower, hand];
    bones.forEach((bone, i) => clipTurns[i]!.copy(bone.quaternion));
    this.root.updateWorldMatrix(true, true);
    if (this.twoHands) {
      this.leftGripTarget();
      solveArm(this.leftArm, gripPosition, gripTurn, tuning.gun.twistShare, reach);
    } else {
      this.poseFreeArm();
    }
    if (this.hold < 1) bones.forEach((bone, i) => bone.quaternion.slerp(clipTurns[i]!, 1 - this.hold));
    // A one-hand weapon with hold data: the fingers close around its grip.
    if (!this.twoHands && this.holdData?.fingers) {
      for (const item of this.holdBones) item.clip.copy(item.bone.quaternion);
      this.root.updateWorldMatrix(true, true);
      turnFingers(this.holdRig.body, this.socket, this.holdData.fingers);
      if (this.hold < 1) for (const { bone, clip } of this.holdBones) bone.quaternion.slerp(clip, 1 - this.hold);
    }
  }

  /** A tool that is no weapon: the elbow is bent, the fist is in front of the body and closes around the handle. No aim. */
  private holdTool(): void {
    for (const item of this.holdBones) item.clip.copy(item.bone.quaternion);
    const { socket, leanDegrees, fingers } = tuning.toolHold;
    placeRightHand(this.holdRig, 0, { ...this.holdData, socket, turnDegrees: [-leanDegrees, 0, 0] });
    if (!this.holdData?.fingers) {
      this.root.updateWorldMatrix(true, true);
      turnFingers(this.holdRig.body, this.socket, fingers as FingerTurn[]);
    }
    if (this.hold < 1) for (const { bone, clip } of this.holdBones) bone.quaternion.slerp(clip, 1 - this.hold);
  }

  /** The own aim of a character with another build (`aimHand` in look.json): the weapon beside the head and not in front of it. */
  private aimPose(player: RemotePlayer): void {
    if (!this.aimSocket || this.twoHands || this.unarmed || isTool(player.weapon) || this.hold <= 0) return;
    for (const item of this.holdBones) item.clip.copy(item.bone.quaternion);
    placeRightHand(this.holdRig, this.pitch, { ...this.holdData, socket: this.aimSocket });
    for (const { bone, clip } of this.holdBones) bone.quaternion.slerp(clip, 1 - this.hold);
    this.root.updateWorldMatrix(true, true);
  }

  /**
   * The calm pose (`calm` in animation.json), blended over the pose of this frame by `weight`: the weapon low, the
   * head on a glance of `calmLook`.
   */
  private calmPose(weight: number, seconds: number): void {
    const glance = this.castHold ? NO_GLANCE : this.calmLook.update(seconds);
    if (weight <= 0) return;
    const share = weight * weight * (3 - 2 * weight);
    if (this.hold > 0) {
      const armShare = share * this.hold;
      for (const item of this.holdBones) item.clip.copy(item.bone.quaternion);
      if (this.twoHands && this.holdData) {
        // The finger turns of a hold add to the pose of the bones. The aim hold already turned the fingers, so the calm
        // hold starts again from the pose before the aim hold. Without this the fingers turned twice (2026-12-19).
        for (const { bone, before } of this.holdBones) bone.quaternion.copy(before);
        const pitch = this.castHold?.pitchDegrees ?? calm.twoHandPitchDegrees;
        holdTwoHands(this.holdRig, pitch * DEG, this.castData(this.holdData), this.gripModel, leftGrip.rotation, true);
      } else {
        const hold = this.holdData ?? {};
        placeRightHand(this.holdRig, 0, { ...hold, socket: this.calmSocket, turnDegrees: CALM_ONE_HAND_TURN });
      }
      for (const { bone, clip } of this.holdBones) bone.quaternion.slerp(clip, 1 - armShare);
      // A blend of two holds moves the weapon between them. The left hand goes back on its grip.
      if (this.twoHands && this.holdData && this.hold >= 1 && armShare < 1) placeLeftHand(this.holdRig, this.castData(this.holdData), this.gripModel, leftGrip.rotation);
    }
    this.root.updateWorldMatrix(true, true);
    const { neckShare } = calm.look;
    this.turnBone(this.neck, Y_AXIS, glance.yaw * neckShare * share);
    this.turnBone(this.neck, X_AXIS, glance.pitch * neckShare * share);
    this.root.updateWorldMatrix(true, true);
    this.turnBone(this.head, Y_AXIS, glance.yaw * (1 - neckShare) * share);
    this.turnBone(this.head, X_AXIS, glance.pitch * (1 - neckShare) * share);
  }

  /** Poses the free left arm (see `freeArm`). Needs the world matrices of this frame. */
  private poseFreeArm(): void {
    const { clavicle, upper, lower, hand } = this.leftArm;
    const [clavicleRest, upperRest, lowerRest, handRest] = this.armRest as [Quaternion, Quaternion, Quaternion, Quaternion];
    // The swing of the left thigh, in the space of the skinned mesh.
    this.skinned.worldToLocal(this.leftThigh.getWorldPosition(thighPoint));
    this.skinned.worldToLocal(this.leftCalf.getWorldPosition(calfPoint));
    const thighSwing = legPitch(calfPoint.sub(thighPoint).normalize()) - this.thighRestPitch;
    const forward = freeArm.forwardDegrees * DEG - freeArm.legSwing * thighSwing;
    armDown.setFromAxisAngle(Z_AXIS, freeArm.downDegrees * DEG);
    // The clavicle goes to its rest turn. The torso turn maps model space to the world.
    clavicle.parent!.getWorldQuaternion(parentTurn);
    clavicle.quaternion.copy(this.clavicleRestLocal);
    parentTurn.multiply(this.clavicleRestLocal);
    torsoTurn.copy(parentTurn).multiply(clavicleRest.clone().invert());
    upperTarget.copy(torsoTurn).multiply(armTurn.setFromAxisAngle(X_AXIS, forward)).multiply(armDown).multiply(upperRest);
    armTurn.setFromAxisAngle(X_AXIS, forward + freeArm.elbowDegrees * DEG).multiply(armDown);
    lowerTarget.copy(torsoTurn).multiply(armTurn).multiply(lowerRest);
    handTarget.copy(torsoTurn).multiply(armTurn).multiply(handRest);
    upper.quaternion.copy(parentTurn.invert()).multiply(upperTarget);
    lower.quaternion.copy(upperTarget.invert()).multiply(lowerTarget);
    hand.quaternion.copy(lowerTarget.invert()).multiply(handTarget);
  }

  /** Turns the upper body up and down with the view of the player. */
  private aim(pitch: number): void {
    this.root.updateWorldMatrix(true, true);
    for (const { bone, part } of this.aimBones) this.turnBone(bone, X_AXIS, pitch * part);
  }

  /** The hold data with the weapon turn of the cast hold added. */
  private castData(data: HoldData): HoldData {
    if (this.castHold?.ownAngles && data.calmShift) data = { ...data, calmShift: undefined };
    const add = this.castHold?.turnDegrees;
    if (!add) return data;
    const base = data.turnDegrees ?? [];
    return { ...data, turnDegrees: [0, 1, 2].map((i) => (base[i] ?? 0) + (add[i] ?? 0)) };
  }

  /** The seconds since the last pose (`move`). */
  private waiting = 0;

  /** The clip under the pose of a beaten boarder who leaves the train (bail.ts). */
  private bailChoice(pose: BailPose, sits: boolean): Choice {
    const rest = { rate: 1, legYaw: 0, start: [] };
    if (pose.walk !== undefined) return { ...rest, base: "walk", at: { seconds: pose.walk } };
    // Who fainted flat gets up in the reverse way.
    if (pose.down > 0 && !sits) return { ...rest, base: "death", at: { share: pose.down } };
    return { ...rest, base: "idle" };
  }

  /**
   * A frame without a new pose (`poseDetail.ts`): the character only goes to its place. The next `update` catches up
   * the time.
   */
  move(player: RemotePlayer, seconds: number): void {
    this.waiting += seconds;
    this.root.position.set(player.x, player.y, player.z);
    // A body with a facing of its own (a ride act) keeps it until the next pose.
    const bail = player.alive ? undefined : this.leave(player.act);
    if (player.act?.face === undefined) this.root.rotation.set(0, player.yaw, 0);
    if (bail) rollBody(this.root, bail.roll);
  }

  update(player: RemotePlayer, frameSeconds: number): void {
    const seconds = frameSeconds + this.waiting;
    this.waiting = 0;
    const thing = player.alive ? this.carries?.(player) : undefined;
    if (thing) this.showThing(thing);
    else this.showWeapon(player.weapon, player.character);
    showLoad(this.held, player.reloadTicks / reloadTicksOf(player));
    this.twoHands = thing !== undefined || getWeapon(player.weapon).hands === 2;
    this.holdData = thing?.hold ?? DEBUG_HOLD ?? holdData(player.weapon);
    // The weapon in the hand: the grip of the hold, or the default grip (one-hand weapons, no hold data).
    applyGrip(this.held, this.holdData ?? {});
    this.pitch = player.alive ? player.pitch : 0;
    this.root.position.set(player.x, player.y, player.z);
    this.root.rotation.set(0, player.yaw, 0);

    // A downed guard has dropped his weapon (simulation.ts), so his hands are empty.
    const beaten = player.bot === true && !player.alive;
    this.held.visible = !this.unarmed && !beaten;
    this.gun.visible = this.held.visible && this.placeholder;
    const sits = beaten && this.sitsDown;
    const pose = this.defeat.pose ?? "death";
    this.picker.down = !beaten || (pose === "faint" && !sits) ? "death" : sits || pose === "stand" ? "idle" : (pose as ClipName);
    this.downSeconds = beaten ? (this.downSeconds ?? 0) + seconds : undefined;
    const bail = beaten ? this.leave(player.act) : undefined;
    const choice = bail ? this.bailChoice(bail, sits) : this.picker.update(player, seconds);
    if (bail) rollBody(this.root, bail.roll);
    // A ride act with a facing (the hand car crew at the pump beam) turns the body to the beam and keeps the head level.
    if (choice.face !== undefined) {
      this.root.rotation.y = choice.face;
      this.pitch = 0;
    }
    this.play(choice.base, choice.rate, choice.at);
    for (const name of choice.start) this.start(name, player);
    for (const { bone, clip } of this.posed) bone.quaternion.copy(clip);
    this.pelvis.position.copy(this.pelvisClip);
    this.mixer.update(seconds);
    for (const { bone, clip } of this.posed) clip.copy(bone.quaternion);
    this.pelvisClip.copy(this.pelvis.position);
    if (this.headSize !== 1) this.head.scale.setScalar(this.headSize);
    for (const { bone, turn } of this.boneOffsets) bone.quaternion.multiply(turn);
    this.legTurn = choice.legYaw;
    this.turnLegs(choice.legYaw);
    if (player.alive) this.aim(choice.face === undefined ? player.pitch : 0);
    if (this.castHold && this.twoHands) {
      this.castHold.prepare?.();
      this.root.updateWorldMatrix(true, true);
    }
    // The left hand lets go of its target for the reload clip and when the character is down.
    const holds = player.alive && (player.reloadTicks === 0 || thing) && !choice.handsFree ? 1 : 0;
    this.hold = approach(this.hold, holds, seconds / tuning.gun.holdFadeSeconds);
    const calmTarget = player.alive && player.calm ? 1 : 0;
    const calmSeconds = calmTarget > this.calmness ? calm.lowerSeconds : calm.raiseSeconds;
    // The cast page shows the hold at once: its figures do not lower the weapon.
    this.calmness = this.castHold && this.twoHands ? 1 : approach(this.calmness, calmTarget, seconds / calmSeconds);
    this.holdWeapon(this.calmness >= 1);
    if (isTool(player.weapon) && !thing && this.hold > 0) this.holdTool();
    this.aimPose(player);
    this.calmPose(this.calmness, seconds);
    if (bail) poseBail(this.root, bail);
    const sitting = bail ? Math.max(bail.sit, sits ? bail.down : 0) : sits ? 1 : 0;
    if (sitting > 0) poseDazed(this.root, this.downSeconds!, this.phase, sitting);

    const { fade } = this.defeat;
    if (fade && this.downSeconds !== undefined) {
      const left = 1 - Math.min(1, Math.max(0, this.downSeconds - fade.afterSeconds) / fade.seconds);
      for (const material of this.materials) {
        material.transparent = true;
        material.opacity = left;
      }
    }
    this.flashTime = Math.max(0, this.flashTime - seconds);
    const flash = this.flashTime > 0 ? look.hitColor : "#000000";
    for (const material of this.materials) material.emissive.set(flash);
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.root.removeFromParent();
    for (const item of this.disposables) item.dispose();
  }
}
