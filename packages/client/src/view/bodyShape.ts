// The torso of a character as the arm IK sees it: the body volumes of the pose check (poseCheck.ts) for the torso
// bones, and the radius of each forearm. The arm solver keeps the elbow and the forearm outside it.
// No browser imports: the Node grip tools use this module too.
import { Matrix4, SkinnedMesh, Vector3 } from "three";
import type { Object3D } from "three";
import { depthInLocal, PART_NAMES, partOfBone, skinLabels, volumeOf } from "./poseCheck.ts";
import type { Volume } from "./poseCheck.ts";
import limits from "../data/poseCheck.json" with { type: "json" };

/** The torso of the pose check (`parts.torso` in poseCheck.json): its volumes are the ones that the arms keep out of. */
const TORSO_PART = PART_NAMES.indexOf("torso");
const FOREARM = /^lowerarm_[lr]$/;
/** The forearm radius is this share of the cell radii of the forearm volume. */
const FOREARM_PERCENTILE = 0.8;

/** The torso of one character. Call `prepare` once per solve, after the torso bones have their pose of the frame. */
export interface BodyShape {
  /** Reads the world matrices of the torso bones. The arm solver calls it before its search. */
  prepare(): void;
  /**
   * How far a round arm part of `radius` (bone units, as `forearm`) around `point` (world space) lies inside the
   * torso, in world meters. 0 when it is clear.
   */
  depth(point: Vector3, radius: number): number;
  /** The forearm radius of each side, in bone units (the units of the armature, the same for all bones). */
  readonly forearm: { readonly l: number; readonly r: number };
}

interface Part {
  readonly bone: Object3D;
  readonly volume: Volume;
  /** World to bone space, from `prepare`. */
  readonly toBone: Matrix4;
  /** World meters per bone-space unit, from `prepare`. */
  scale: number;
}

const local = new Vector3();
const head = new Vector3();

/**
 * Measures the torso volumes and the forearm radii of the first skinned mesh under `root` in its rest pose (the bind
 * pose). A skinned vertex sits at `bone.matrixWorld · boneInverse · bindMatrix · vertex`, so the bone space of the
 * volumes is the space of `bone.matrixWorld`.
 */
export function bodyShape(root: Object3D): BodyShape {
  let skinned: SkinnedMesh | undefined;
  root.traverse((object) => {
    if (!skinned && object instanceof SkinnedMesh) skinned = object;
  });
  if (!skinned) throw new Error("bodyShape: no skinned mesh under the root.");
  const mesh = skinned;
  const { bones, boneInverses } = mesh.skeleton;
  const position = mesh.geometry.getAttribute("position");
  const skinIndex = mesh.geometry.getAttribute("skinIndex");
  const skinWeight = mesh.geometry.getAttribute("skinWeight");
  const weights = Array.from({ length: skinWeight.count * 4 }, (_, i) => skinWeight.getComponent(Math.floor(i / 4), i % 4));
  const labels = skinLabels(bones.map((bone) => bone.name), skinIndex.array as ArrayLike<number>, weights);
  const boneIndex = new Map(bones.map((bone, index) => [bone.name, index]));
  const members = new Map<string, Vector3[]>();
  const vertex = new Vector3();
  for (let v = 0; v < position.count; v += 1) {
    const name = labels.volumeBones[labels.volume[v]!]!;
    if (partOfBone(name) !== TORSO_PART && !FOREARM.test(name)) continue;
    const index = boneIndex.get(name)!;
    vertex.fromBufferAttribute(position, v).applyMatrix4(mesh.bindMatrix).applyMatrix4(boneInverses[index]!);
    if (!members.has(name)) members.set(name, []);
    members.get(name)!.push(vertex.clone());
  }
  const parts: Part[] = [];
  const forearm = { l: 0, r: 0 };
  /** World meters per bone unit: the bones carry the scale of the model. */
  const scaleOf = (bone: Object3D) => new Vector3().setFromMatrixColumn(bone.matrixWorld, 0).length();
  for (const [name, points] of members) {
    const bone = bones.find((item) => item.name === name)!;
    const volume = volumeOf(name, points);
    if (!volume) continue;
    if (FOREARM.test(name)) {
      const radii = Array.from(volume.radius).filter((r) => r > 0).sort((a, b) => a - b);
      // A high share, not the median: a thick sleeve bulges (a cardigan went 7 cm into the chest with the median).
      forearm[name.endsWith("_l") ? "l" : "r"] = radii[Math.floor(radii.length * FOREARM_PERCENTILE)] ?? 0;
    } else parts.push({ bone, volume: filled(volume), toBone: new Matrix4(), scale: 1 });
  }
  if (parts.length === 0) throw new Error("bodyShape: the mesh has no torso volume.");
  return {
    forearm,
    prepare() {
      for (const part of parts) {
        part.toBone.copy(part.bone.matrixWorld).invert();
        part.scale = scaleOf(part.bone);
      }
    },
    depth(point, radius) {
      let deepest = 0;
      for (const part of parts) {
        head.setFromMatrixPosition(part.bone.matrixWorld);
        const reach = (part.volume.reach + radius) * part.scale;
        if (head.distanceToSquared(point) > reach * reach) continue;
        local.copy(point).applyMatrix4(part.toBone);
        // The arm surface is `radius` nearer to the bone axis than the arm axis: measure that point.
        const distance = Math.hypot(local.x, local.z);
        if (distance > 1e-9) {
          // Keep a little of the direction: the cell of a point depends on it.
          const keep = Math.max(0.01, 1 - Math.min(radius, distance) / distance);
          local.set(local.x * keep, local.y, local.z * keep);
        }
        deepest = Math.max(deepest, depthInLocal(part.volume, local) * part.scale);
      }
      return deepest;
    },
  };
}

/**
 * A copy of a volume without empty cells: an empty cell takes the radius of the nearest filled slice in the same
 * direction. The pose check leaves a cell with too few skin points empty (it then counts as "outside"). The low and
 * high slices of a torso bone have such holes, and the arm search found its way through them (2026-12-19).
 */
function filled(volume: Volume): Volume {
  const { slices, directions } = limits.volumes;
  const radius = Float64Array.from(volume.radius);
  for (let direction = 0; direction < directions; direction += 1) {
    for (let slice = 0; slice < slices; slice += 1) {
      if (radius[slice * directions + direction]! > 0) continue;
      for (let step = 1; step < slices; step += 1) {
        const near = [slice - step, slice + step].filter((s) => s >= 0 && s < slices).map((s) => volume.radius[s * directions + direction]!);
        const found = Math.max(0, ...near);
        if (found > 0) {
          radius[slice * directions + direction] = found;
          break;
        }
      }
    }
  }
  return { ...volume, radius };
}
