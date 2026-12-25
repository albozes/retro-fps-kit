/**
 * Turns a character in the scene into a pose check sample (poseCheck.ts), so that a test can measure
 * the pose that the game shows, after all clips, IK and hand-made turns.
 *
 * Space: the bind space of the skinned mesh, for the rest pose and for the pose. A moved or scaled
 * figure gives the same numbers as one at the origin.
 */
import { Matrix4, Mesh, type Object3D, Quaternion, SkinnedMesh, Vector3 } from "three";
import { type BoneFrame, type PoseReport, type PoseSample, type Prop, checkPose, skinLabels } from "./poseCheck.ts";

function frameOf(matrix: Matrix4): BoneFrame {
  const position = new Vector3();
  const quaternion = new Quaternion();
  matrix.decompose(position, quaternion, new Vector3());
  return { position: [position.x, position.y, position.z], quaternion: [quaternion.x, quaternion.y, quaternion.z, quaternion.w] };
}

/** The pose of the first skinned mesh under `root`, with the meshes on its `weapon` bone as one prop. */
export function poseSampleOf(name: string, root: Object3D): PoseSample {
  root.updateMatrixWorld(true);
  let skinned: SkinnedMesh | undefined;
  root.traverse((object) => {
    if (!skinned && object instanceof SkinnedMesh) skinned = object;
  });
  if (!skinned) throw new Error(`${name}: no skinned mesh under the root.`);
  const mesh = skinned;
  const geometry = mesh.geometry;
  const position = geometry.getAttribute("position");
  const skinIndex = geometry.getAttribute("skinIndex");
  const skinWeight = geometry.getAttribute("skinWeight");
  if (!geometry.index) throw new Error(`${name}: the skinned mesh has no index.`);
  const { bones, boneInverses } = mesh.skeleton;
  const labels = skinLabels(
    bones.map((bone) => bone.name),
    skinIndex.array as ArrayLike<number>,
    Array.from({ length: skinWeight.count * 4 }, (_, i) => skinWeight.getComponent(Math.floor(i / 4), i % 4)),
  );
  const count = position.count;
  const rest = new Float64Array(count * 3);
  const posed = new Float64Array(count * 3);
  const p = new Vector3();
  for (let v = 0; v < count; v++) {
    p.fromBufferAttribute(position, v).applyMatrix4(mesh.bindMatrix);
    rest.set([p.x, p.y, p.z], v * 3);
    mesh.applyBoneTransform(v, p.fromBufferAttribute(position, v)).applyMatrix4(mesh.bindMatrix);
    posed.set([p.x, p.y, p.z], v * 3);
  }
  // World space to bind space. three.js keeps bindMatrixInverse at the inverse of matrixWorld (attached bind mode).
  const toBind = mesh.bindMatrix.clone().multiply(mesh.matrixWorld.clone().invert());
  const poseBones: Record<string, BoneFrame> = {};
  const restBones: Record<string, BoneFrame> = {};
  bones.forEach((bone, i) => {
    poseBones[bone.name] = frameOf(toBind.clone().multiply(bone.matrixWorld));
    restBones[bone.name] = frameOf(boneInverses[i]!.clone().invert());
  });
  const props: Prop[] = [];
  const socket = bones.find((bone) => bone.name === "weapon");
  if (socket) {
    const positions: number[] = [];
    const index: number[] = [];
    socket.traverseVisible((object) => {
      if (!(object instanceof Mesh) || object instanceof SkinnedMesh) return;
      const attribute = object.geometry.getAttribute("position");
      const offset = positions.length / 3;
      const toProp = toBind.clone().multiply(object.matrixWorld);
      for (let v = 0; v < attribute.count; v++) {
        p.fromBufferAttribute(attribute, v).applyMatrix4(toProp);
        positions.push(p.x, p.y, p.z);
      }
      const ids: number[] = object.geometry.index ? Array.from(object.geometry.index.array as ArrayLike<number>) : Array.from({ length: attribute.count }, (_, i) => i);
      index.push(...ids.map((i) => i + offset));
    });
    if (positions.length > 0) props.push({ name: "weapon", positions, index });
  }
  return {
    name,
    rest,
    posed,
    index: geometry.index.array as ArrayLike<number>,
    part: labels.part,
    volume: labels.volume,
    volumeBones: labels.volumeBones,
    props,
    bones: poseBones,
    restBones,
  };
}

/** Measures the pose of the character under `root`. `at` and `push` of each penetration are in world space. */
export function checkFigure(name: string, root: Object3D): PoseReport {
  const report = checkPose(poseSampleOf(name, root));
  let skinned: SkinnedMesh | undefined;
  root.traverse((object) => {
    if (!skinned && object instanceof SkinnedMesh) skinned = object;
  });
  const toWorld = skinned!.matrixWorld.clone().multiply(skinned!.bindMatrix.clone().invert());
  const turn = new Quaternion();
  toWorld.decompose(new Vector3(), turn, new Vector3());
  return {
    ...report,
    penetrations: report.penetrations.map((p) => {
      const at = new Vector3(...p.at).applyMatrix4(toWorld);
      const push = new Vector3(...p.push).applyQuaternion(turn);
      return { ...p, at: [at.x, at.y, at.z], push: [push.x, push.y, push.z] };
    }),
  };
}
