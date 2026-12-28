// Where the head and the hands of the headset are in the world. The headset measures them in the room of the player.
// Pure math, without a browser. The room turns and moves so that the head comes to the eye of the player in the game.
import { Matrix4, Quaternion, Vector3 } from "three";
import { wrapAngle } from "@kit/sim";
import type { Hand } from "@kit/sim";

const UP = new Vector3(0, 1, 0);

/** A place in the room or in the world. */
export interface Place {
  readonly position: Vector3;
  readonly turn: Quaternion;
}

/** The angles of a direction, as `directionFrom` of the sim reads them. */
export function anglesOf(turn: Quaternion): { yaw: number; pitch: number } {
  const forward = new Vector3(0, 0, -1).applyQuaternion(turn);
  const pitch = Math.asin(Math.min(1, Math.max(-1, forward.y)));
  // Straight up or down has no yaw. The top of the head shows the way then.
  const way = Math.abs(forward.y) < 0.98 ? forward : new Vector3(0, forward.y > 0 ? -1 : 1, 0).applyQuaternion(turn);
  return { yaw: Math.atan2(-way.x, -way.z), pitch };
}

export class Rig {
  /** The turn of the room in the world, in radians. */
  yaw = 0;
  /** The point of the room that lies at the eye of the standing player. */
  private readonly middle = new Vector3();
  /** The room in the world. */
  readonly matrix = new Matrix4();
  private readonly leash: number;

  constructor(leashMeters: number) {
    this.leash = leashMeters;
  }

  /** The head is at the eye now, and it looks to `yaw`. */
  start(head: Place, yaw: number): void {
    this.middle.copy(head.position);
    this.yaw = wrapAngle(yaw - anglesOf(head.turn).yaw);
  }

  /** Turns the player around the head, so the picture turns and does not move. */
  turn(angle: number, head: Place): void {
    const lean = head.position.clone().sub(this.middle).setY(0);
    this.yaw = wrapAngle(this.yaw + angle);
    // The head keeps its place in the world: the old lean, seen from the turned room.
    lean.applyAxisAngle(UP, -angle);
    this.middle.x = head.position.x - lean.x;
    this.middle.z = head.position.z - lean.z;
  }

  /** The head cannot go farther from the body than the leash, else it goes through a wall. */
  hold(head: Place): void {
    const [x, z] = [head.position.x - this.middle.x, head.position.z - this.middle.z];
    const length = Math.hypot(x, z);
    if (length <= this.leash) return;
    const part = 1 - this.leash / length;
    this.middle.x += x * part;
    this.middle.z += z * part;
  }

  /** How far the head is below the standing head, in meters. */
  drop(head: Place): number {
    return this.middle.y - head.position.y;
  }

  /** A place of the room from the eye, along the axes of the world. */
  fromEye(place: Vector3): Vector3 {
    return place.clone().sub(this.middle).applyAxisAngle(UP, this.yaw);
  }

  turned(turn: Quaternion): Quaternion {
    return new Quaternion().setFromAxisAngle(UP, this.yaw).multiply(turn);
  }

  /** The aim of a hand. `eyeLift`: the eye of the sim is this far below the eye of the picture. `barrel`: the barrel is this far above the hand. */
  hand(place: Place, eyeLift: number, barrel: number, reach: number): Hand {
    const turn = this.turned(place.turn);
    const from = this.fromEye(place.position).add(new Vector3(0, barrel, 0).applyQuaternion(turn));
    const inside = (value: number) => Math.min(reach, Math.max(-reach, value));
    return { x: inside(from.x), y: inside(from.y + eyeLift), z: inside(from.z), ...anglesOf(turn) };
  }

  /** The person is down and lies on the side: the head is at `head` in the room now, looks to `yaw` in the world, and tips over by `roll`. */
  lie(head: Place, yaw: number, roll: number): void {
    this.lying = { at: head.position.clone(), tip: new Quaternion().setFromAxisAngle(new Vector3(Math.sin(yaw), 0, Math.cos(yaw)), roll) };
  }

  stand(): void {
    this.lying = undefined;
  }

  /** How the room is tipped. Undefined while the player stands. */
  get tip(): Quaternion | undefined {
    return this.lying?.tip;
  }
  private lying: { readonly at: Vector3; readonly tip: Quaternion } | undefined;

  /** The eye of the picture is at `eye`. */
  place(eye: Vector3): void {
    const turn = new Quaternion().setFromAxisAngle(UP, this.yaw);
    if (this.lying) turn.premultiply(this.lying.tip);
    const at = eye.clone().sub((this.lying?.at ?? this.middle).clone().applyQuaternion(turn));
    this.matrix.compose(at, turn, new Vector3(1, 1, 1));
  }
}
