// The first-person arms of the game in Node: the same FirstPersonArms code and IK as in the browser, without a
// renderer. The grip solver uses it to score the wrist bend and the view of a hold.
import { Group, Mesh, Object3D, PerspectiveCamera, Triangle, Vector3 } from "three";
import { FirstPersonArms } from "../../packages/client/src/view/firstPersonArms.ts";
import { GRIP, HOME, stanceData, stanceFrom, stanceLeftGrip, viewOffset } from "../../packages/client/src/view/stance.ts";
import type { StanceData } from "../../packages/client/src/view/stance.ts";
import { loadGlb } from "./glb.ts";
import { gameFolder } from "../build/gameFolder.ts";
import { DEFAULT_CHARACTER, getCharacter } from "@kit/sim";

/** The camera of the browser tests: 1280 × 720, vertical field of view and near plane as in the game. */
const ASPECT = 1280 / 720;

export interface ArmResult {
  /** Degrees past the wrist limits (animation.json, gun.wristLimits). The game tests want less than 1. */
  rightWrist: number;
  leftWrist: number;
  /** Meters from each hand to its grip: more than 0 when the arm cannot reach. */
  rightReach: number;
  leftReach: number;
  /** Upper-arm vertices in the view (sleeve near the camera). The game test wants 0. */
  upperArm: number;
  /** The smallest depth of an arm vertex in the view, in meters. The game test wants more than 0.2. */
  nearest: number;
  /** How far each elbow is outside the view: 1 is on the edge of the picture. The game test wants more than 1.3. */
  rightElbow: number;
  leftElbow: number;
  /** The left wrist in degrees: toward the palm (+) or the back (-), toward the thumb (+) or the little finger (-), roll. */
  leftWristAngles?: { flexion: number; radial: number; twist: number };
}

export class ArmCheck {
  private readonly arms: FirstPersonArms;
  private readonly camera = new PerspectiveCamera(56, ASPECT, 0.05, 100);
  private readonly frame = new Object3D();
  private readonly weapon: string;
  private offset: Vector3;
  private readonly base: StanceData | undefined;
  /** Stance values over the look.json stance and under the values of each check, for example a body pose. */
  body: StanceData = {};

  private constructor(arms: FirstPersonArms, weapon: string) {
    this.arms = arms;
    this.weapon = weapon;
    this.offset = viewOffset(weapon);
    this.base = stanceData(weapon);
    // As WeaponView: the camera holds the view root, the root holds the gun and the arms.
    const root = new Group();
    const gun = new Group();
    gun.position.copy(HOME);
    this.frame.position.copy(GRIP).add(this.offset);
    gun.add(this.frame);
    root.add(gun, arms.root);
    this.camera.add(root);
    this.camera.updateMatrixWorld(true);
  }

  static async load(weapon: string, character = DEFAULT_CHARACTER): Promise<ArmCheck> {
    const gltf = await loadGlb(`${gameFolder}/assets/models/${getCharacter(character).model}.glb`);
    const check = new ArmCheck(new FirstPersonArms({ scene: gltf.scene, animations: gltf.animations }, character), weapon);
    check.frame.add((await loadGlb(`${gameFolder}/assets/models/weapons/${weapon}.glb`)).scene);
    return check;
  }

  /**
   * The contact of the hands with the weapon, as the game measures it (FirstPersonArms.contact, debug flag fpCheck):
   * the deepest cut of each hand bone into the weapon, in millimeters. Slow (about a second): only for finalists.
   */
  cuts(values: StanceData, side: "l" | "r"): Record<string, number> {
    this.check(values);
    const contact = this.arms.contact(this.frame)[side];
    return Object.fromEntries(Object.entries(contact).map(([bone, item]) => [bone, item.cut]));
  }

  /** Sets the view offset of the weapon (as `weaponViewOffsets` or the debug flag fpOffset). */
  setOffset(offset: readonly number[]): void {
    this.offset = new Vector3(...(offset as [number, number, number]));
    this.frame.position.copy(GRIP).add(this.offset);
    this.camera.updateMatrixWorld(true);
  }

  /**
   * Where the left forearm line (elbow to wrist) meets the bottom edge of the picture, as a share of the picture
   * width from the left (0 left edge, 1 right edge), for the pose of the last `check`. `side` "r": the right forearm.
   */
  leftForearmExit(side: "l" | "r" = "l"): number {
    const toCamera = this.camera.matrixWorld.clone().invert();
    const tanY = Math.tan((this.camera.fov * Math.PI) / 360);
    const tanX = tanY * this.camera.aspect;
    const screen = (name: string) => {
      const p = this.arms.root.getObjectByName(name)!.getWorldPosition(new Vector3()).applyMatrix4(toCamera);
      return [p.x / (-p.z * tanX), p.y / (-p.z * tanY)] as [number, number];
    };
    const [e, w] = [screen(`lowerarm_${side}`), screen(`hand_${side}`)];
    const t = (-1 - w[1]) / (e[1] - w[1]);
    return Math.round(((w[0] + t * (e[0] - w[0]) + 1) / 2) * 1000) / 1000;
  }

  /** The full contact (gap, cut, inside) of each bone of one hand and its forearm, as `cuts`. */
  contact(values: StanceData, side: "l" | "r"): Record<string, { gap: number; cut: number; inside: number; n: number }> {
    this.check(values);
    return this.arms.contact(this.frame)[side];
  }

  /** The head points of some bones in weapon model space (meters), for the pose of the last `check`. */
  points(names: readonly string[]): Record<string, number[]> {
    const toWeapon = this.frame.matrixWorld.clone().invert();
    const out: Record<string, number[]> = {};
    for (const name of names) {
      const bone = this.arms.root.getObjectByName(name);
      if (!bone) throw new Error(`No bone "${name}" in the first-person arms.`);
      out[name] = bone.getWorldPosition(new Vector3()).applyMatrix4(toWeapon).toArray().map((v) => Math.round(v * 1000) / 1000);
    }
    return out;
  }

  /**
   * The angle between the left forearm (elbow to wrist) and a weapon axis (`point`, `direction` in weapon model
   * space), in degrees, for the pose of the last `check`: in the picture (screen space) and from above (camera x and
   * z). 0 is parallel: the forearm lies along the gun.
   */
  leftForearmAngle(point: readonly number[], direction: readonly number[]): { screen: number; above: number } {
    const toCamera = this.camera.matrixWorld.clone().invert();
    const bone = (name: string) => this.arms.root.getObjectByName(name)!.getWorldPosition(new Vector3()).applyMatrix4(toCamera);
    const onGun = (p: Vector3) => p.applyMatrix4(this.frame.matrixWorld).applyMatrix4(toCamera);
    const a = onGun(new Vector3(...point));
    const b = onGun(new Vector3(...point).addScaledVector(new Vector3(...direction).normalize(), 0.2));
    const elbow = bone("lowerarm_l");
    const wrist = bone("hand_l");
    const angle = (u: number[], v: number[]) => {
      const cos = (u[0]! * v[0]! + u[1]! * v[1]!) / (Math.hypot(u[0]!, u[1]!) * Math.hypot(v[0]!, v[1]!));
      return Math.round((Math.acos(Math.max(-1, Math.min(1, cos))) * 1800) / Math.PI) / 10;
    };
    const screen = (p: Vector3) => [p.x / -p.z, p.y / -p.z];
    const [se, sw, sa, sb] = [elbow, wrist, a, b].map(screen) as [number[], number[], number[], number[]];
    return {
      screen: angle([sw[0]! - se[0]!, sw[1]! - se[1]!], [sb[0]! - sa[0]!, sb[1]! - sa[1]!]),
      above: angle([wrist.x - elbow.x, wrist.z - elbow.z], [b.x - a.x, b.z - a.z]),
    };
  }

  private triangles: Triangle[] | undefined;

  /**
   * The distance from the left forearm axis (elbow to wrist bone line) to the weapon surface, in meters, at 25, 50
   * and 75 % of the way from the elbow, for the pose of the last `check`. The skin lies about 3 to 4 cm around the
   * axis, so a forearm that hugs the gun has axis distances of about 4 cm.
   */
  leftForearmClearance(): number[] {
    if (!this.triangles) {
      this.triangles = [];
      this.frame.traverse((object) => {
        if (!(object instanceof Mesh)) return;
        const p = object.geometry.getAttribute("position");
        const index = object.geometry.getIndex();
        const count = index ? index.count : p.count;
        const v = (i: number) => new Vector3().fromBufferAttribute(p, index ? index.getX(i) : i).applyMatrix4(object.matrixWorld);
        for (let i = 0; i + 2 < count; i += 3) this.triangles!.push(new Triangle(v(i), v(i + 1), v(i + 2)));
      });
    }
    const elbow = this.arms.root.getObjectByName("lowerarm_l")!.getWorldPosition(new Vector3());
    const wrist = this.arms.root.getObjectByName("hand_l")!.getWorldPosition(new Vector3());
    const closest = new Vector3();
    return [0.25, 0.5, 0.75].map((t) => {
      const point = elbow.clone().lerp(wrist, t);
      let least = Infinity;
      for (const triangle of this.triangles!) least = Math.min(least, triangle.closestPointToPoint(point, closest).distanceTo(point));
      return Math.round(least * 1000) / 1000;
    });
  }

  /** Poses the arms for stance values over the look.json stance of the weapon, as the debug flag fpStance does. */
  check(values: StanceData): ArmResult {
    const data = { ...this.base, ...this.body, ...values };
    const stance = stanceFrom(this.weapon, data);
    const leftGrip = stanceLeftGrip(data) ?? new Vector3(0, 0, -0.25);
    this.arms.update(this.frame, leftGrip, this.offset, stance);
    // The renderer does this before each frame. A skinned mesh in "attached" bind mode needs it for its vertices.
    this.camera.updateMatrixWorld(true);
    const errors = this.arms.gripErrors(this.frame, leftGrip);
    const view = this.arms.viewCheck(this.camera);
    const tanY = Math.tan((this.camera.fov * Math.PI) / 360);
    const outside = ([x, y, z]: number[]) =>
      -z! <= 0 ? Infinity : Math.max(Math.abs(x!) / (-z! * tanY * this.camera.aspect), Math.abs(y!) / (-z! * tanY));
    return {
      rightWrist: errors.rightWrist.excess,
      leftWrist: errors.leftWrist?.excess ?? 0,
      rightReach: errors.right,
      leftReach: errors.left ?? 0,
      upperArm: view.upperArm,
      nearest: view.nearest,
      rightElbow: outside(view.joints.r.elbow),
      leftElbow: stance.bothHands ? outside(view.joints.l.elbow) : Infinity,
      leftWristAngles: errors.leftWrist
        ? { flexion: -errors.leftWrist.bendZ, radial: errors.leftWrist.bendX, twist: errors.leftWrist.twist }
        : undefined,
    };
  }
}

/** The cost of the view of the arms: the limits of a good look, with a small margin. */
export function viewCost(arm: ArmResult): number {
  return (
    arm.upperArm +
    Math.max(0, 0.22 - arm.nearest) * 1000 +
    Math.max(0, 1.4 - arm.rightElbow) * 100 +
    Math.max(0, 1.4 - arm.leftElbow) * 100
  );
}

/**
 * The body pose (`bodyTurnDegrees`, `bodyShift`) for a hold with both wrists inside their limits and the arms out of
 * the view. A pose near `start` costs less. Gives the stance values and the arm result. `bodyShift` x goes up to
 * 0.2 m: a long gun needs the shoulder far to frame right (the hunting rifle, 0.2).
 */
export function searchBody(arm: ArmCheck, hold: StanceData, start: StanceData): { body: StanceData; result: ArmResult; cost: number } {
  const startTurn = start.bodyTurnDegrees ?? 0;
  const [sx, sy, sz] = (start.bodyShift ?? [0, 0, 0]) as [number, number, number];
  let best: { body: StanceData; result: ArmResult; cost: number } | undefined;
  const round = (v: number) => Math.round(v * 1000) / 1000;
  for (let turn = 0; turn <= 70; turn += 10)
    for (let x = -0.08; x <= 0.201; x += 0.04)
      for (let y = -0.3; y <= 0.051; y += 0.05)
        for (let z = -0.15; z <= 0.101; z += 0.05) {
          const body = { bodyTurnDegrees: turn, bodyShift: [round(x), round(y), round(z)] };
          const result = arm.check({ ...hold, ...body });
          const cost =
            Math.max(0, result.rightWrist - 0.5) * 20 +
            Math.max(0, result.leftWrist - 0.5) * 5 +
            Math.max(0, result.rightReach - 0.02) * 2000 +
            Math.max(0, result.leftReach - 0.02) * 2000 +
            viewCost(result) +
            Math.hypot(x - sx, y - sy, z - sz) * 10 +
            Math.abs(turn - startTurn) * 0.02;
          if (!best || cost < best.cost) best = { body, result, cost };
        }
  return best!;
}
