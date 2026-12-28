// Hand and arm helpers for first person, third person and the grip tools (tools/grip/). No browser imports.
import { Matrix4, Mesh, Quaternion, Ray, SkinnedMesh, Triangle, Vector3 } from "three";
import type { Bone, Object3D, Skeleton } from "three";
import { turnInWorld } from "./armIk.ts";
import type { ArmChain } from "./armIk.ts";

/** A turn of a finger bone around its joint. The axis is in socket space: x right, y forward, z up. */
export interface FingerTurn {
  readonly bone: string;
  readonly axis: readonly number[];
  readonly degrees: number;
}

/** The contact of one hand bone with a weapon, in millimeters. See `handContact`. */
export interface BoneContact {
  gap: number;
  cut: number;
  inside: number;
  n: number;
}

const axis = new Vector3();
const boneTurn = new Quaternion();
const extraTurn = new Quaternion();
const fingerTurn = new Quaternion();
const socketTurn = new Quaternion();
const position = new Vector3();
const scale = new Vector3();

/** Turns a bone around an axis of the character root (local space of `root`), by `angle` radians. */
export function turnBoneInRoot(root: Object3D, bone: Object3D, rootAxis: Vector3, angle: number): void {
  bone.updateWorldMatrix(true, false);
  bone.getWorldQuaternion(boneTurn).invert().multiply(root.quaternion);
  axis.copy(rootAxis).applyQuaternion(boneTurn);
  bone.quaternion.multiply(extraTurn.setFromAxisAngle(axis, angle));
}

/** The bones that `findBone` found, for each model. The finger pose asks for 15 bones of each character on each frame. */
const foundBones = new WeakMap<Object3D, Map<string, Bone>>();

export function findBone(root: Object3D, name: string): Bone {
  let found = foundBones.get(root);
  if (!found) foundBones.set(root, (found = new Map()));
  const known = found.get(name);
  if (known) return known;
  const bone = root.getObjectByName(name);
  if (!bone || !(bone as Bone).isBone) throw new Error(`The character model has no bone "${name}". See skills/make-character/rig.md.`);
  found.set(name, bone as Bone);
  return bone as Bone;
}

export function armChain(body: Object3D, side: "l" | "r"): ArmChain {
  return {
    clavicle: findBone(body, `clavicle_${side}`),
    upper: findBone(body, `upperarm_${side}`),
    lower: findBone(body, `lowerarm_${side}`),
    hand: findBone(body, `hand_${side}`),
  };
}

/** The local turn of the hand relative to the forearm in the rest pose of the rig (`WristFit.rest`). */
export const wristRest = (skeleton: Skeleton, chain: ArmChain): Quaternion => restTurn(skeleton, chain.lower, chain.hand);

/** The local turn of a bone relative to its parent in the rest pose of the rig. */
export function restTurn(skeleton: Skeleton, parent: Object3D, child: Object3D): Quaternion {
  const bind = (bone: Object3D) => {
    const index = skeleton.bones.indexOf(bone as Bone);
    if (index < 0) throw new Error(`The skeleton has no bone "${bone.name}".`);
    return skeleton.boneInverses[index]!.clone().invert();
  };
  const rest = new Quaternion();
  new Matrix4().copy(bind(parent)).invert().multiply(bind(child)).decompose(position, rest, scale);
  return rest;
}

/**
 * Turns finger bones in list order. The axes are in socket space, so they follow the weapon. With `suffix`, only the
 * bones of one hand turn (`_r` or `_l`).
 */
export function turnFingers(body: Object3D, socket: Object3D, turns: readonly FingerTurn[], suffix?: string): void {
  socket.getWorldQuaternion(socketTurn);
  for (const item of turns) {
    if (suffix && !item.bone.endsWith(suffix)) continue;
    axis.set(...(item.axis as [number, number, number])).applyQuaternion(socketTurn).normalize();
    fingerTurn.setFromAxisAngle(axis, (item.degrees * Math.PI) / 180);
    turnInWorld(findBone(body, item.bone), fingerTurn);
  }
}

/**
 * How each hand touches the weapon, per bone of the hand and the forearm (`lowerarm_<side>`), in millimeters: `gap` is the smallest distance of its
 * vertices to the weapon surface (negative: inside), `cut` is the deepest vertex inside the weapon, `inside` counts
 * the vertices more than 1 mm inside. A finger that holds the weapon has a gap near 0 and no cut. The world matrices
 * must be current. Slow: only for tests and tools.
 */
export function handContact(
  meshes: readonly SkinnedMesh[],
  weapon: Object3D,
  sides: readonly ("l" | "r")[],
): Record<"l" | "r", Record<string, BoneContact>> {
  const triangles: Triangle[] = [];
  weapon.traverse((object) => {
    if (!(object instanceof Mesh) || object instanceof SkinnedMesh) return;
    const corners = object.geometry.getAttribute("position");
    const index = object.geometry.getIndex();
    const count = index ? index.count : corners.count;
    const corner = (i: number) => new Vector3().fromBufferAttribute(corners, index ? index.getX(i) : i).applyMatrix4(object.matrixWorld);
    for (let i = 0; i + 2 < count; i += 3) triangles.push(new Triangle(corner(i), corner(i + 1), corner(i + 2)));
  });
  const rays = [new Vector3(0.577, 0.612, 0.54).normalize(), new Vector3(-0.48, -0.53, 0.7).normalize()];
  const ray = new Ray();
  const hit = new Vector3();
  const closest = new Vector3();
  const isInside = (point: Vector3) =>
    rays.every((direction) => {
      ray.set(point, direction);
      let hits = 0;
      for (const { a, b, c } of triangles) if (ray.intersectTriangle(a, b, c, false, hit)) hits += 1;
      return hits % 2 === 1;
    });
  const result: Record<"l" | "r", Record<string, BoneContact>> = { l: {}, r: {} };
  const point = new Vector3();
  for (const side of sides) {
    // The forearm counts too: a forearm that goes through the weapon is a fault (tools/grip/README.md).
    const pattern = new RegExp(`^(lowerarm|hand|index|middle|ring|pinky|thumb)_(0[1-3]_)?${side}$`);
    for (const mesh of meshes) {
      const index = mesh.geometry.getIndex();
      if (!index) continue;
      const joints = mesh.geometry.getAttribute("skinIndex");
      const weights = mesh.geometry.getAttribute("skinWeight");
      const seen = new Set<number>();
      for (let i = 0; i < index.count; i += 1) seen.add(index.getX(i));
      for (const vertex of seen) {
        let best = 0;
        let bone = 0;
        for (let j = 0; j < 4; j += 1) {
          const weight = weights.getComponent(vertex, j);
          if (weight > best) [best, bone] = [weight, joints.getComponent(vertex, j)];
        }
        const name = mesh.skeleton.bones[bone]?.name ?? "";
        if (!pattern.test(name)) continue;
        mesh.getVertexPosition(vertex, point).applyMatrix4(mesh.matrixWorld);
        let distance = Infinity;
        for (const triangle of triangles) distance = Math.min(distance, triangle.closestPointToPoint(point, closest).distanceTo(point));
        const signed = distance < 0.04 && isInside(point) ? -distance : distance;
        const item = (result[side][name] ??= { gap: Infinity, cut: 0, inside: 0, n: 0 });
        item.gap = Math.min(item.gap, Math.round(signed * 10000) / 10);
        item.cut = Math.max(item.cut, Math.round(-signed * 10000) / 10);
        if (signed < -0.001) item.inside += 1;
        item.n += 1;
      }
    }
  }
  return result;
}
