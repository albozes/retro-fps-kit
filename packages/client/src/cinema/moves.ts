import { AdditiveBlending, CanvasTexture, Group, InstancedMesh, MathUtils, Matrix4, Mesh, PointLight, Quaternion, SpotLight, Sprite, SpriteMaterial, Vector3 } from "three";
import type { Object3D } from "three";
import type { PlayerState, Vec3 } from "@kit/sim";
import { armChain, findBone } from "../view/handPose.ts";
import type { CharacterView } from "../view/characterView.ts";

/** Moves a part of the level model along keys, for example a car at a gate. Only films use it. */
export interface PartMove {
  /** The names of the objects in the level model. They move together. */
  readonly parts: readonly string[];
  /** The place on the floor where the model has the parts. */
  readonly origin: Vec3;
  /** The yaw (degrees) that the parts have in the model. Without it their front is to -z. */
  readonly facing?: number;
  /** `t`: seconds of the scene. `yaw` and `roll`: degrees. A yaw of 0 looks along -z, 90 along -x. */
  readonly keys: readonly { readonly t: number; readonly at: Vec3; readonly yaw: number; readonly roll?: number }[];
  /** Two headlights: the right one in the frame of the parts (the left one mirrors it), the brightness and the size of the glow in meters. */
  readonly light?: { readonly at: Vec3; readonly power: number; readonly glow: number };
  /** An actor in the seat. `hips` is the middle of the hips and `feet` the middle of the ankles, both in the frame of the parts. `seat` is the place of the actor at the start of the jump. It holds the steering `wheel` (its middle) with both hands, and its weapon shows after the landing. From `out` to `land` (seconds) it jumps to its own place in the scene. */
  readonly rider?: { readonly id: string; readonly seat: Vec3; readonly out: number; readonly land: number; readonly hop: number; readonly drive?: { readonly hips: Vec3; readonly feet: Vec3; readonly wheel: { readonly at: Vec3; readonly radius: number } } };
}

export interface PartPose {
  readonly at: Vec3;
  /** Radians. */
  readonly yaw: number;
  readonly roll: number;
}

/** The pose at a second of the scene: a smooth curve through the keys, at rest before the first and after the last. */
export function movePose(keys: PartMove["keys"], second: number): PartPose {
  const channels = keys.map(({ at, yaw, roll = 0 }) => [...at, yaw, roll]);
  const last = keys.length - 1;
  const time = MathUtils.clamp(second, keys[0]!.t, keys[last]!.t);
  let i = 0;
  while (i < last - 1 && time > keys[i + 1]!.t) i += 1;
  const next = Math.min(i + 1, last);
  const span = keys[next]!.t - keys[i]!.t;
  const s = span > 0 ? (time - keys[i]!.t) / span : 0;
  // The speed at a key comes from its neighbors. The parts start at full speed and end at rest.
  const speed = (k: number, c: number) => {
    if (k === last) return 0;
    const [a, b] = [Math.max(0, k - 1), k + 1];
    return (channels[b]![c]! - channels[a]![c]!) / (keys[b]!.t - keys[a]!.t);
  };
  const value = (c: number) => {
    const [p, q] = [channels[i]![c]!, channels[next]![c]!];
    return (2 * s ** 3 - 3 * s ** 2 + 1) * p + (s ** 3 - 2 * s ** 2 + s) * span * speed(i, c) + (3 * s ** 2 - 2 * s ** 3) * q + (s ** 3 - s ** 2) * span * speed(next, c);
  };
  return { at: [value(0), value(1), value(2)], yaw: value(3) * MathUtils.DEG2RAD, roll: value(4) * MathUtils.DEG2RAD };
}

/** The rider as the picture shows it: in the seat, then in the air, then the actor of the simulation. */
export function riderState(move: PartMove, second: number, own: PlayerState): PlayerState {
  const { rider } = move;
  if (!rider || second >= rider.land) return own;
  const { at, yaw } = movePose(move.keys, second);
  const [x, y, z] = rider.seat;
  const seat = { x: at[0] + Math.cos(yaw) * x + Math.sin(yaw) * z, y: at[1] + y, z: at[2] - Math.sin(yaw) * x + Math.cos(yaw) * z };
  if (second < rider.out) return { ...own, ...seat, yaw, pitch: 0, vx: 0, vy: 0, vz: 0, crouch: 1, onGround: true };
  const part = (second - rider.out) / (rider.land - rider.out);
  const mix = (from: number, to: number) => from + (to - from) * part;
  const turn = Math.atan2(Math.sin(own.yaw - yaw), Math.cos(own.yaw - yaw));
  return { ...own, x: mix(seat.x, own.x), y: mix(seat.y, own.y) + rider.hop * 4 * part * (1 - part), z: mix(seat.z, own.z), yaw: yaw + turn * part, crouch: Math.max(0, 1 - part * 4), onGround: false };
}

/** How far the driver turns the wheel for each radian per second of the car, and the most (radians). */
const STEER = { share: 0.16, most: 0.8 };
/** The wrist is behind and above the rim, because the fingers hold it. Meters. */
const WRIST = { up: 0.03, back: 0.09 };

/** Turns a bone so that its child points to a place. */
function pointBone(bone: Object3D, child: Object3D, to: Vector3): void {
  const from = bone.getWorldPosition(new Vector3());
  const now = child.getWorldPosition(new Vector3()).sub(from).normalize();
  const turn = new Quaternion().setFromUnitVectors(now, to.clone().sub(from).normalize());
  const world = turn.multiply(bone.getWorldQuaternion(new Quaternion()));
  bone.quaternion.copy(bone.parent!.getWorldQuaternion(new Quaternion()).invert().multiply(world));
  bone.updateWorldMatrix(false, true);
}

/** The sitting pose: the lean of the back to the front (radians), half the distance of the ankles, and how far the knees go to the outside. */
const SIT = { lean: 0.06, feet: 0.08, knees: 0.2 };

/** Gives a bone a direction in the world. */
function turnBone(bone: Object3D, world: Quaternion): void {
  bone.quaternion.copy(bone.parent!.getWorldQuaternion(new Quaternion()).invert().multiply(world));
  bone.updateWorldMatrix(false, true);
}

/** Bends a limb of two bones so that its end is at a place. The middle joint goes to the side of `pole`. */
function bendLimb(upper: Object3D, lower: Object3D, end: Object3D, target: Vector3, pole: Vector3): void {
  const start = upper.getWorldPosition(new Vector3());
  const joint = lower.getWorldPosition(new Vector3());
  const [a, b] = [joint.distanceTo(start), end.getWorldPosition(new Vector3()).distanceTo(joint)];
  const way = target.clone().sub(start);
  const length = MathUtils.clamp(way.length(), Math.abs(a - b) + 0.01, (a + b) * 0.985);
  way.normalize();
  const side = pole.clone().addScaledVector(way, -pole.dot(way)).normalize();
  const along = (a * a - b * b + length * length) / (2 * length);
  const bend = Math.sqrt(Math.max(0, a * a - along * along));
  pointBone(upper, lower, start.clone().addScaledVector(way, along).addScaledVector(side, bend));
  pointBone(lower, end, start.clone().addScaledVector(way, length));
}

/**
 * The rider drives: it sits on the seat with an upright back, its legs go below the steering wheel, and both hands hold the
 * wheel. The game has no sitting clip. In the jump the body goes back to the pose of the clip. Call it after the pose of the frame.
 */
export function poseDriver(move: PartMove, second: number, view: CharacterView): void {
  const { rider } = move;
  if (!rider) return;
  view.unarmed = second < rider.land;
  if (!rider.drive) return;
  const share = 1 - MathUtils.clamp((second - rider.out) / 0.2, 0, 1);
  if (share <= 0) return;
  const pose = movePose(move.keys, second);
  const rate = (movePose(move.keys, second + 0.02).yaw - movePose(move.keys, second - 0.02).yaw) / 0.04;
  const steer = MathUtils.clamp(-rate * STEER.share, -STEER.most, STEER.most);
  const car = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), pose.yaw);
  const place = (x: number, y: number, z: number) => new Vector3(x, y, z).applyQuaternion(car).add(new Vector3(...pose.at));
  const { hips, feet, wheel } = rider.drive;
  view.root.updateWorldMatrix(true, true);

  const [pelvis, neck, head] = [findBone(view.root, "pelvis"), findBone(view.root, "neck_01"), findBone(view.root, "Head")];
  const legs = (["l", "r"] as const).map((side) => ({ upper: findBone(view.root, `thigh_${side}`), lower: findBone(view.root, `calf_${side}`), end: findBone(view.root, `foot_${side}`), toes: findBone(view.root, `ball_${side}`) }));
  const arms = (["l", "r"] as const).map((side) => armChain(view.root, side));
  const turned = [pelvis, head, ...legs.flatMap(({ upper, lower, end }) => [upper, lower, end]), ...arms.flatMap(({ upper, lower }) => [upper, lower])];
  const before = turned.map((bone) => bone.quaternion.clone());
  const stood = pelvis.position.clone();
  const look = head.getWorldQuaternion(new Quaternion());

  // The hips look to the front of the car. Then the back goes upright and the head looks to the front as before.
  pelvis.position.copy(pelvis.parent!.worldToLocal(place(...hips)));
  pelvis.updateWorldMatrix(false, true);
  const at = (bone: Object3D) => bone.getWorldPosition(new Vector3());
  const across = at(legs[1]!.upper).sub(at(legs[0]!.upper)).normalize();
  turnBone(pelvis, new Quaternion().setFromUnitVectors(across, new Vector3(1, 0, 0).applyQuaternion(car)).multiply(pelvis.getWorldQuaternion(new Quaternion())));
  const back = at(neck).sub(at(pelvis)).normalize();
  const upright = new Vector3(0, Math.cos(SIT.lean), -Math.sin(SIT.lean)).applyQuaternion(car);
  turnBone(pelvis, new Quaternion().setFromUnitVectors(back, upright).multiply(pelvis.getWorldQuaternion(new Quaternion())));
  turnBone(head, look);

  legs.forEach(({ upper, lower, end, toes }, i) => {
    const side = i === 0 ? -1 : 1;
    bendLimb(upper, lower, end, place(feet[0] + side * SIT.feet, feet[1], feet[2]), new Vector3(side * SIT.knees, 1, 0).applyQuaternion(car));
    // The shoe points to the front and a little down, so it stays inside the car.
    pointBone(end, toes, at(end).add(new Vector3(0, -0.35, -1).applyQuaternion(car)));
  });
  arms.forEach(({ upper, lower, hand }, i) => {
    const side = i === 0 ? -1 : 1;
    const [x, y, z] = wheel.at;
    const target = place(x + side * Math.cos(steer) * wheel.radius, y - side * Math.sin(steer) * wheel.radius + WRIST.up, z + WRIST.back);
    // The elbow goes down and a little to the outside.
    bendLimb(upper, lower, hand, target, new Vector3(side * 0.55, -1, 0.1).applyQuaternion(car));
  });

  pelvis.position.lerp(stood, 1 - share);
  turned.forEach((bone, i) => bone.quaternion.slerp(before[i]!, 1 - share));
  pelvis.updateWorldMatrix(false, true);
}

/** A soft round light. */
function glowPicture(): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const pen = canvas.getContext("2d")!;
  const light = pen.createRadialGradient(32, 32, 0, 32, 32, 32);
  for (const [at, share] of [[0, 1], [0.18, 0.85], [0.4, 0.25], [1, 0]] as const) light.addColorStop(at, `rgb(255 255 255 / ${share})`);
  pen.fillStyle = light;
  pen.fillRect(0, 0, 64, 64);
  return new CanvasTexture(canvas);
}

/** The light of both headlights on the ground, for the game: one lamp of the light pool in front of the car. */
const GAME_LAMP = { up: 0.7, ahead: 3.2, power: 0.09, meters: 9 };

/** A copy of an instanced part (a parked car) that can move. The instance itself hides until `rest`. */
function freeInstance(instanced: InstancedMesh): Mesh {
  const mesh = new Mesh(instanced.geometry, instanced.material);
  const place = new Matrix4();
  instanced.getMatrixAt(0, place);
  place.decompose(mesh.position, mesh.quaternion, mesh.scale);
  mesh.receiveShadow = instanced.receiveShadow;
  mesh.castShadow = instanced.castShadow;
  return mesh;
}

interface Body {
  readonly move: PartMove;
  readonly body: Group;
  readonly lights: Object3D[];
  readonly instances: InstancedMesh[];
}

/** The moving parts in the picture. */
export class MovingParts {
  private readonly bodies: Body[] = [];
  private readonly moves: readonly PartMove[];
  /**
   * The headlights of a game: `GameView.addLamp` takes them before the shaders compile. Without a lamp the parts bring
   * their own spot light (films). A new light in a running game would compile all materials again.
   */
  private readonly lamp: PointLight | undefined;

  constructor(moves: readonly PartMove[], lamp?: PointLight) {
    this.moves = moves;
    this.lamp = lamp;
  }

  /** Takes the parts out of the loaded level model. */
  take(root: Object3D): void {
    for (const move of this.moves) {
      const body = new Group();
      const turn = new Group();
      turn.rotation.y = -(move.facing ?? 0) * MathUtils.DEG2RAD;
      const inner = new Group();
      inner.position.set(-move.origin[0], -move.origin[1], -move.origin[2]);
      turn.add(inner);
      body.add(turn);
      const instances: InstancedMesh[] = [];
      for (const name of move.parts) {
        const part = root.getObjectByName(name);
        if (!part) throw new Error(`The level model has no part "${name}" for the film.`);
        if (part instanceof InstancedMesh) {
          inner.add(freeInstance(part));
          instances.push(part);
        } else inner.add(part);
      }
      const lights: Object3D[] = [];
      if (move.light) {
        const [x, y, z] = move.light.at;
        if (!this.lamp) {
          const lamp = new SpotLight("#ffd9a0", move.light.power, 30, 0.5, 0.7, 1.4);
          lamp.position.set(0, y, z - 0.2);
          lamp.target.position.set(0, 0, z - 9);
          lights.push(lamp, lamp.target);
        }
        const glow = new SpriteMaterial({ map: glowPicture(), color: "#ffdca8", blending: AdditiveBlending, depthWrite: false, fog: false });
        for (const side of [x, -x]) {
          const halo = new Sprite(glow);
          halo.position.set(side, y, z);
          halo.scale.setScalar(move.light.glow);
          lights.push(halo);
        }
        body.add(...lights);
      }
      root.add(body);
      this.bodies.push({ move, body, lights, instances });
    }
  }

  /** True after `take`. */
  get taken(): boolean {
    return this.bodies.length > 0;
  }

  update(second: number): void {
    for (const { move, body, lights, instances } of this.bodies) {
      const { at, yaw, roll } = movePose(move.keys, second);
      body.visible = true;
      for (const light of lights) light.visible = true;
      // The village sets the count of its instances in each frame. A layer mask of 0 hides them from all cameras.
      for (const instance of instances) instance.layers.mask = 0;
      body.position.set(...at);
      body.rotation.set(0, yaw, roll, "YXZ");
      body.updateMatrixWorld(true);
      if (this.lamp && move.light) {
        this.lamp.position.set(0, GAME_LAMP.up, move.light.at[2] - GAME_LAMP.ahead).applyMatrix4(body.matrixWorld);
        this.lamp.intensity = move.light.power * GAME_LAMP.power;
      }
    }
  }

  /** Puts the parts back to their place in the level, with the lights off. */
  rest(): void {
    for (const { move, body, lights, instances } of this.bodies) {
      for (const light of lights) light.visible = false;
      for (const instance of instances) instance.layers.set(0);
      if (instances.length > 0) body.visible = false;
      body.position.set(...move.origin);
      body.rotation.set(0, (move.facing ?? 0) * MathUtils.DEG2RAD, 0, "YXZ");
      body.updateMatrixWorld(true);
    }
    if (this.lamp) this.lamp.intensity = 0;
  }

  /** The headlight lamp for a game. `GameView.addLamp` puts it into the light pool. */
  static gameLamp(): PointLight {
    return new PointLight("#ffd9a0", 0, GAME_LAMP.meters, 1.4);
  }
}
