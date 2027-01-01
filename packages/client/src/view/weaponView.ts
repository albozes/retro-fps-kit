import { BoxGeometry, Euler, Group, Matrix4, Mesh, Object3D, PerspectiveCamera, Vector3 } from "three";
import { isEmptyHands, reloadTicksOf } from "@kit/sim";
import type { PlayerState } from "@kit/sim";
import tuning from "../data/animation.json" with { type: "json" };
import feedback from "@game/data/view/feedback.json" with { type: "json" };
import look from "@game/data/view/look.json" with { type: "json" };
import itemData from "@game/data/view/weaponItems.json" with { type: "json" };
import type { HandsFrame, HeldThing } from "../module.ts";
import { heldModel, isTool, plainTool } from "./plainTool.ts";
import { createMaterial } from "./materials.ts";
import { FirstPersonArms } from "./firstPersonArms.ts";
import { GRIP, HOME, stanceData, stanceFrom, stanceLeftGrip, viewOffset, viewTurn } from "./stance.ts";
import type { StanceData } from "./stance.ts";
import type { Model } from "./models.ts";
import { MeleeSwing } from "./meleeSwing.ts";
import { ease, toward } from "./motion.ts";
import { showLoad } from "./weaponModel.ts";
import type { WeaponModels } from "./weaponModel.ts";

/** The stance data of a weapon, with the debug launch flag `fpStance` over it. */
function stanceOf(weapon: string): StanceData | undefined {
  return DEBUG.stance && weapon !== "" ? { ...stanceData(weapon), ...DEBUG.stance } : stanceData(weapon);
}

/** The left-hand grip of the placeholder, in weapon model space. The tuning gives it in socket space (y forward, z up). */
const [gripX, gripY, gripZ] = tuning.gun.grips.l.position as [number, number, number];
const PLACEHOLDER_LEFT_GRIP = new Vector3(gripX, gripZ, -gripY);

/**
 * Debug launch flag `fpOrbit=<yaw>,<pitch>,<distance>[,r|l]`: the first-person weapon and arms turn in front of the
 * camera, so a test sees the hold from the side, from below or from the front. Degrees and meters. The centre is
 * the right-hand grip (`r`), the left-hand grip (`l`) or, without a letter, between the hands. Debug launch flag `fpCheck`: the debug state measures the contact of the hands with the weapon.
 * Debug launch flag `fpStance=<base64url JSON>`: stance values (as in look.json) over the stance of the shown weapon,
 * so a test shows grip options of tools/grip/solve.ts without a new build.
 * Debug launch flag `fpOffset=<x>,<y>,<z>`: the view offset of the shown weapon in meters, over `weaponViewOffsets`.
 * Debug launch flag `fpRest=<x>,<y>,<z>,<pitch>,<yaw>`: the pose of the lowered weapon, over `loweredWeapon` in feedback.json.
 * Debug launch flag `fpPhase=kick|reload|hidden`: the weapon holds the peak of the kick or the middle of the reload,
 * or the weapon and the arms hide (a test measures the share of the picture that they cover).
 */
function debugFlags(): {
  orbit?: { yaw: number; pitch: number; distance: number; hand?: string };
  check: boolean;
  stance?: StanceData;
  offset?: Vector3;
  phase?: string;
  rest?: number[];
} {
  const params = new URLSearchParams(globalThis.location?.search ?? "");
  const [yaw, pitch, distance, hand] = params.get("fpOrbit")?.split(",") ?? [];
  const numbers = [yaw, pitch, distance].map(Number) as [number, number, number];
  return {
    orbit: yaw !== undefined && numbers.every(Number.isFinite) ? { yaw: numbers[0], pitch: numbers[1], distance: numbers[2], hand } : undefined,
    check: params.has("fpCheck"),
    offset: params.get("fpOffset")?.split(",").length === 3 ? new Vector3(...(params.get("fpOffset")!.split(",").map(Number) as [number, number, number])) : undefined,
    phase: params.get("fpPhase") ?? undefined,
    rest: params.get("fpRest")?.split(",").map(Number),
    stance: params.has("fpStance") ? (JSON.parse(atob(params.get("fpStance")!.replace(/-/g, "+").replace(/_/g, "/"))) as StanceData) : undefined,
  };
}
const DEBUG = debugFlags();
/** The fingers of an empty hand in a strike. */
const FIST = tuning.meleeSwing.fist.fingers.flatMap((finger) => tuning.meleeSwing.fist.degrees.map((degrees, i) => ({ bone: `${finger}_0${i + 1}_r`, axis: [1, 0, 0], degrees })));
/** The lowered weapon: x, y, z in meters, nose down and turn to the left in degrees. */
const REST = DEBUG.rest ?? [...feedback.loweredWeapon.offset, feedback.loweredWeapon.pitchDegrees, feedback.loweredWeapon.yawDegrees];

const DEGREES = Math.PI / 180;
const NO_SHIFT = new Vector3();

/** Gives the model of a character, or `undefined` while it loads. */
export type CharacterModels = (character: string) => Model | undefined;

/**
 * The weapon in front of the camera: the model of the player's weapon, or a placeholder of boxes.
 * The arms of the player's character hold it.
 */
export class WeaponView {
  /** The camera-space group. */
  readonly root = new Group();
  /** The weapon. It moves with the kick, the walk and the reload. */
  private readonly gun = new Group();
  private readonly placeholder = new Group();
  /** The stand-in of a tool without a model, for example a wrench. */
  private readonly plainTool: Group;
  /** A tool is in the hand, with a model or as the plain tool. */
  private toolShown = false;
  /** The share of the working pose, and the seconds of work: a hold tool turns to and fro at its object. */
  private work = 0;
  private workTime = 0;
  private readonly placeholderMuzzle = new Object3D();
  /** The placeholder in weapon model space: the origin is the right-hand grip. */
  private readonly placeholderFrame = new Object3D();
  private readonly models: WeaponModels;
  private readonly characters: CharacterModels;
  private arms: FirstPersonArms | undefined;
  /** The weapon model (or the placeholder frame) and its left-hand grip. The hands hold these. */
  private frame: Object3D;
  private leftGrip = PLACEHOLDER_LEFT_GRIP;
  /** The view offset of the weapon. The arms move with it. */
  private readonly offset = new Vector3();
  private stance = stanceFrom("", undefined);
  /** The weapon id of the model that shows now. */
  private shown: string | undefined;
  private model: Object3D | undefined;
  private muzzlePoint: Object3D;
  private kick = 0;
  /** The weapon hangs in the hand of a headset (vr/headset.ts), not in front of the camera. Only the hand holds it there. */
  inHand = false;
  /** A menu of the headset is open: the hand points, and holds no weapon. */
  stowed = false;
  /** In a headset, the left hand holds the front of the weapon (vr/twoHands.ts). */
  leftHolds = false;
  /** The head of the player in a headset. */
  head: Object3D | undefined;
  /** The barrel is this far above the grip of the weapon, in meters. A tool has none. */
  barrelHeight = GRIP.y * -1;
  /** The melee strike. */
  readonly melee = new MeleeSwing();
  /** The turn of the camera in a strike, in degrees: nose up, left, lean left. */
  viewTurn: readonly [number, number, number] = [0, 0, 0];
  private walk = 0;
  /** The share of the way to the lowered weapon. */
  private rest = 0;
  /** The thing of a module in the hands, in place of the weapon. */
  private thing: HeldThing | undefined;
  /** Asks the modules for a thing in the hands (`ViewPart.hands`). */
  hands: ((frame: HandsFrame) => HeldThing | undefined) | undefined;

  constructor(models: WeaponModels, characters: CharacterModels) {
    this.models = models;
    this.characters = characters;
    const material = createMaterial({ color: look.weaponColor }, "weapon");
    const barrel = new Mesh(new BoxGeometry(0.04, 0.05, 0.26), material);
    const grip = new Mesh(new BoxGeometry(0.035, 0.11, 0.05), material);
    grip.position.copy(GRIP);
    this.placeholderMuzzle.position.set(0, 0, -0.14);
    barrel.add(this.placeholderMuzzle);
    this.placeholderFrame.position.copy(GRIP);
    this.placeholder.add(barrel, grip, this.placeholderFrame);
    this.plainTool = plainTool(material);
    this.plainTool.traverse((object) => (object.castShadow = false));
    this.plainTool.position.copy(GRIP);
    this.plainTool.visible = false;
    this.gun.add(this.placeholder, this.plainTool);
    this.gun.position.copy(HOME);
    this.root.add(this.gun);
    this.muzzlePoint = this.placeholderMuzzle;
    this.frame = this.placeholderFrame;
  }

  /** The weapon id of the model that shows now, with `:<skin>` for a texture variant and without the tint of the group. Tests read it. */
  get weapon(): string | undefined {
    return this.shown?.split("~")[0];
  }

  /** Shows the model of a weapon. While the model loads, the old picture stays. */
  private show(weapon: string, character: string): void {
    const found = this.models(weapon, character);
    if (found === undefined) return;
    const key = found?.key ?? weapon;
    if (key === this.shown) return;
    this.shown = key;
    this.model?.removeFromParent();
    this.model = undefined;
    this.toolShown = isTool(weapon);
    this.plainTool.visible = this.toolShown && found === null;
    this.placeholder.visible = found === null && !this.toolShown && !isEmptyHands(weapon);
    this.muzzlePoint = this.placeholderMuzzle;
    this.frame = this.placeholderFrame;
    this.leftGrip = PLACEHOLDER_LEFT_GRIP;
    this.offset.set(0, 0, 0);
    this.barrelHeight = isTool(weapon) || isEmptyHands(weapon) ? 0 : -GRIP.y;
    this.stance = stanceFrom(weapon, stanceOf(weapon));
    // All fingers close around a handle, and in a fist. A tool has no trigger.
    if ((this.toolShown || isEmptyHands(weapon)) && !stanceOf(weapon)?.triggerFinger) this.stance = stanceFrom(weapon, { ...stanceOf(weapon), triggerFinger: [], ...(isEmptyHands(weapon) ? { fingers: FIST } : {}) });
    if (found === null) return;
    const model = found.model.scene.clone();
    // The weapon is part of the camera. Its shadow would fall on the level in front of the player.
    model.traverse((object) => (object.castShadow = false));
    if (!this.toolShown) this.barrelHeight = found.muzzle.y;
    this.offset.copy(DEBUG.offset ?? viewOffset(weapon));
    const held = heldModel(weapon, model);
    held.position.copy(GRIP).add(this.offset);
    held.rotation.copy(viewTurn(weapon));
    this.gun.add(held);
    this.model = held;
    this.frame = held;
    this.leftGrip = stanceLeftGrip(stanceOf(weapon)) ?? found.leftGrip;
    this.muzzlePoint = new Object3D();
    this.muzzlePoint.position.copy(found.muzzle);
    model.add(this.muzzlePoint);
  }

  /** Shows the arms of the character. While the model loads, the weapon shows without arms. */
  private showArms(character: string, costume: number): void {
    if (this.arms?.character === character && this.arms.costume === costume) return;
    const model = this.characters(character);
    if (!model) return;
    this.arms?.dispose();
    this.arms = new FirstPersonArms(model, character, costume);
    this.root.add(this.arms.root);
  }

  /** The distance from each hand to its grip, in meters, or `undefined` without arms. Tests read it. */
  gripErrors():
    | (ReturnType<FirstPersonArms["gripErrors"]> & {
        view?: ReturnType<FirstPersonArms["viewCheck"]>;
        contact?: ReturnType<FirstPersonArms["contact"]>;
      })
    | undefined {
    if (!this.arms) return undefined;
    const camera = this.root.parent;
    const view = camera instanceof PerspectiveCamera ? this.arms.viewCheck(camera) : undefined;
    const contact = DEBUG.check && this.model ? this.arms.contact(this.model) : undefined;
    return { ...this.arms.gripErrors(this.frame, this.leftGrip), view, contact };
  }

  /** In the hand, the grip of the weapon is the origin, and the barrel points forward. */
  private placeInHand(): void {
    if (this.arms) [this.arms.handOnly, this.arms.head] = [this.inHand, this.head];
    if (!this.inHand) {
      if (this.wasInHand) {
        this.root.position.set(0, 0, 0);
        this.root.quaternion.identity();
      }
      this.wasInHand = false;
      return;
    }
    this.wasInHand = true;
    const rest = new Matrix4();
    if (this.model) rest.makeRotationFromEuler(this.model.rotation);
    rest.setPosition(HOME.clone().add(GRIP).add(this.offset));
    rest.invert().decompose(this.root.position, this.root.quaternion, this.root.scale);
  }
  private wasInHand = false;

  fire(): void {
    this.kick = 1;
  }

  /** The share of the way to the lowered weapon (tests). */
  get calm(): { rest: number } {
    return { rest: this.rest };
  }

  /** The thing of a module shows in the hands. */
  get handsFull(): boolean {
    return this.thing !== undefined && this.root.visible;
  }

  /** Where the left palm holds the weapon or the thing of a module, from the grip of the right hand. Undefined: it is for one hand, or nothing shows. */
  get front(): Vector3 | undefined {
    const { leftGrip, stance } = this.thing ?? { leftGrip: this.leftGrip, stance: this.stance };
    return this.root.visible && stance.bothHands ? this.arms?.leftPalm(leftGrip, stance) : undefined;
  }

  /** The muzzle as an object: -z points along the barrel. It moves with the weapon. */
  muzzleObject(): Object3D {
    return this.muzzlePoint;
  }

  muzzle(): Vector3 {
    this.root.updateWorldMatrix(true, true);
    return this.muzzlePoint.getWorldPosition(new Vector3());
  }

  /** Debug launch flag `fpOrbit`: turns the posed weapon and arms in front of the camera. See `debugFlags`. */
  private orbit({ yaw, pitch, distance, hand }: { yaw: number; pitch: number; distance: number; hand?: string }): void {
    this.root.updateWorldMatrix(true, true);
    const right = this.frame.getWorldPosition(new Vector3());
    const left = this.leftGrip.clone().applyMatrix4(this.frame.matrixWorld);
    const centre = hand === "r" || !this.stance.bothHands ? right : hand === "l" ? left : right.lerp(left, 0.5);
    this.root.worldToLocal(centre);
    const degrees = Math.PI / 180;
    this.root.quaternion.setFromEuler(new Euler(pitch * degrees, yaw * degrees, 0, "YXZ"));
    this.root.position.set(0, 0, -distance).sub(centre.applyQuaternion(this.root.quaternion));
  }

  /** Gives the strength of the kick: 0 is at rest, 1 is the peak of a weapon with the normal kick. `working`: the player holds the trigger of a `hold` tool. */
  update(player: PlayerState, seconds: number, working = false): number {
    this.show(player.weapon, player.character);
    this.showArms(player.character, player.costume ?? 0);
    if (this.arms) this.arms.leftHolds = this.inHand && this.leftHolds;
    this.kick = Math.max(0, this.kick - seconds / feedback.weaponKickSeconds);
    // A real hand moves the weapon already.
    const speed = player.onGround && !this.inHand ? Math.hypot(player.vx, player.vz) : 0;
    this.walk += speed * seconds * 1.6;
    const reloadTicks = reloadTicksOf(player);
    // The weapon goes down and comes back during the reload.
    const reload = DEBUG.phase === "reload" ? 1 : Math.sin((Math.PI * player.reloadTicks) / reloadTicks);
    if (this.model) showLoad(this.model, player.reloadTicks / reloadTicks);
    const scales: Readonly<Record<string, number | string>> = feedback.weaponKickScale;
    const kick = (DEBUG.phase === "kick" ? 1 : this.kick ** 2) * Number(scales[player.weapon] ?? 1);
    const swing = this.melee.update(player.weapon, seconds);
    this.viewTurn = swing?.view ?? [0, 0, 0];
    this.root.visible = player.alive && !this.stowed && DEBUG.phase !== "hidden" && (!isEmptyHands(player.weapon) || swing !== undefined);
    this.gun.position.set(
      HOME.x + Math.sin(this.walk) * 0.0016 * speed,
      HOME.y + Math.abs(Math.cos(this.walk)) * 0.0018 * speed - reload * 0.22,
      HOME.z + kick * feedback.weaponKickMeters,
    );
    this.gun.rotation.set(kick * feedback.weaponKickRadians - reload * 0.7, 0, 0);
    if (this.toolShown) {
      const { pitchDegrees, yawDegrees, rollDegrees, workSeconds, workDegrees, workForwardMeters } = itemData.plainTool;
      this.work = toward(this.work, working, seconds, 0.15);
      this.workTime = this.work > 0 ? this.workTime + seconds : 0;
      const turn = Math.sin((this.workTime * Math.PI * 2) / workSeconds) * workDegrees * this.work;
      this.gun.rotation.x -= pitchDegrees * DEGREES;
      this.gun.rotation.y += yawDegrees * DEGREES;
      this.gun.rotation.z += (rollDegrees + turn) * DEGREES;
      this.gun.position.z -= workForwardMeters * this.work;
    }
    if (DEBUG.orbit) {
      this.root.position.set(0, 0, 0);
      this.root.quaternion.identity();
    }
    this.rest = toward(this.rest, player.lowered === true, seconds, feedback.loweredWeapon.seconds);
    // A real hand lowers the weapon by itself.
    const rest = this.inHand ? 0 : ease(this.rest);
    const [restX, restY, restZ, restPitch, restYaw] = REST as [number, number, number, number, number];
    this.gun.position.x += rest * restX;
    this.gun.position.y += rest * restY;
    this.gun.position.z += rest * restZ;
    this.gun.rotation.x -= rest * restPitch * DEGREES;
    this.gun.rotation.y += rest * restYaw * DEGREES;
    const sway = { x: Math.sin(this.walk) * 0.0016 * speed, y: Math.abs(Math.cos(this.walk)) * 0.0018 * speed };
    const thing = this.hands?.({ player, seconds, gun: this.gun, rest: this.rest, sway, inHand: this.inHand });
    if (thing?.object !== this.thing?.object) this.thing?.object.removeFromParent();
    this.thing = thing;
    this.gun.visible = !thing;
    if (thing) {
      if (!thing.object.parent) this.root.add(thing.object);
      if (thing.hidden) this.root.visible = false;
      if (this.inHand) {
        for (const held of [this.root, thing.object]) {
          held.position.set(0, 0, 0);
          held.quaternion.identity();
        }
        if (thing.away) {
          thing.object.position.copy(thing.away.position);
          thing.object.quaternion.copy(thing.away.turn);
        }
        if (this.arms) this.arms.handOnly = true;
        this.wasInHand = true;
      } else if (this.wasInHand) this.placeInHand();
      this.arms?.update(thing.object, thing.leftGrip, NO_SHIFT, thing.stance);
      return kick;
    }
    if (swing) {
      this.gun.updateMatrix();
      swing.matrix.multiply(this.gun.matrix).decompose(this.gun.position, this.gun.quaternion, this.gun.scale);
    }
    this.arms?.update(this.frame, this.leftGrip, swing ? swing.body.add(this.offset) : this.offset, this.stance);
    if (DEBUG.orbit) this.orbit(DEBUG.orbit);
    this.placeInHand();
    return kick;
  }
}
