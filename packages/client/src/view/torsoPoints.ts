// The torso of a character in its rest pose, for a thing that a person wears (`CarriedThing.back`).
import { BufferAttribute, Matrix4, Mesh, SkinnedMesh, Vector3 } from "three";
import type { Bone, Object3D } from "three";

const TORSO = /^(pelvis|spine_\d+|clavicle_[lr])$/;

/**
 * The points of the skin and the clothes of the torso, in meters. The origin is the chest bone, and the axes are those
 * of the character: x right, y up, -z forward.
 */
export function torsoPoints(skinned: SkinnedMesh, chest: Bone): Vector3[] {
  const origin = new Vector3().setFromMatrixPosition(restOf(skinned, chest));
  return torsoOf(skinned).points.map((point) => point.sub(origin));
}

/** The torso in the rest space of the mesh, with the number of each vertex. */
function torsoOf(skinned: SkinnedMesh): { points: Vector3[]; vertices: number[] } {
  const torso = new Set(skinned.skeleton.bones.flatMap(({ name }, index) => (TORSO.test(name) ? [index] : [])));
  const position = skinned.geometry.getAttribute("position");
  const joints = skinned.geometry.getAttribute("skinIndex");
  const weights = skinned.geometry.getAttribute("skinWeight");
  const points: Vector3[] = [];
  const vertices: number[] = [];
  for (let vertex = 0; vertex < position.count; vertex += 1) {
    let share = 0;
    for (let at = 0; at < 4; at += 1) if (torso.has(joints.getComponent(vertex, at))) share += weights.getComponent(vertex, at);
    if (share <= 0.5) continue;
    points.push(new Vector3().fromBufferAttribute(position, vertex).applyMatrix4(skinned.bindMatrix));
    vertices.push(vertex);
  }
  return { points, vertices };
}

/** How many points of the torso move one point of a soft thing. */
const NEAREST = 24;
/** Square meters. A larger value makes the bend smoother. */
const SMOOTH = 1e-3;

/**
 * Hangs a thing on the chest bone. Its place is in the space of `torsoPoints`. A mesh with `userData.soft` bends with the
 * body: it moves like the nearest points of the torso. Its attribute `firm` (0 to 1) gives the share that stays with the chest. The answer takes the thing off.
 */
export function wear(skinned: SkinnedMesh, chest: Bone, thing: Object3D): () => void {
  const rest = restOf(skinned, chest);
  const origin = new Vector3().setFromMatrixPosition(rest);
  const soft: Mesh[] = [];
  thing.traverse((object) => {
    if (object.userData["soft"] && object instanceof Mesh) soft.push(object);
  });
  const bands = soft.map((mesh) => {
    mesh.removeFromParent();
    const band = soften(mesh, skinned, chest, origin);
    skinned.parent!.add(band);
    return band;
  });
  thing.applyMatrix4(rest.clone().invert().multiply(new Matrix4().makeTranslation(origin)));
  chest.add(thing);
  return () => {
    thing.removeFromParent();
    for (const band of bands) {
      band.removeFromParent();
      band.geometry.dispose();
    }
  };
}

function soften(mesh: Mesh, skinned: SkinnedMesh, chest: Bone, origin: Vector3): SkinnedMesh {
  const { points, vertices } = torsoOf(skinned);
  const joints = skinned.geometry.getAttribute("skinIndex");
  const weights = skinned.geometry.getAttribute("skinWeight");
  const { geometry } = mesh;
  const position = geometry.getAttribute("position");
  const firm = geometry.getAttribute("firm");
  const chestJoint = skinned.skeleton.bones.indexOf(chest);
  const skinIndex = new Uint16Array(position.count * 4);
  const skinWeight = new Float32Array(position.count * 4);
  const back = skinned.bindMatrix.clone().invert();
  const point = new Vector3();
  for (let vertex = 0; vertex < position.count; vertex += 1) {
    point.fromBufferAttribute(position, vertex).add(origin);
    const near = points.map((one, at) => ({ at, far: one.distanceToSquared(point) })).sort((a, b) => a.far - b.far).slice(0, NEAREST);
    const shares = new Map<number, number>();
    for (const { at, far } of near) {
      for (let slot = 0; slot < 4; slot += 1) {
        const joint = joints.getComponent(vertices[at]!, slot);
        shares.set(joint, (shares.get(joint) ?? 0) + weights.getComponent(vertices[at]!, slot) / (far + SMOOTH));
      }
    }
    if (firm) {
      const share = firm.getX(vertex);
      const sum = [...shares.values()].reduce((all, one) => all + one, 0);
      for (const [joint, one] of shares) shares.set(joint, one * (1 - share));
      shares.set(chestJoint, (shares.get(chestJoint) ?? 0) + sum * share);
    }
    const strongest = [...shares].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const sum = strongest.reduce((all, [, share]) => all + share, 0);
    strongest.forEach(([joint, share], slot) => {
      skinIndex[vertex * 4 + slot] = joint;
      skinWeight[vertex * 4 + slot] = share / sum;
    });
    point.applyMatrix4(back);
    position.setXYZ(vertex, point.x, point.y, point.z);
  }
  geometry.setAttribute("skinIndex", new BufferAttribute(skinIndex, 4));
  geometry.setAttribute("skinWeight", new BufferAttribute(skinWeight, 4));
  const band = new SkinnedMesh(geometry, mesh.material);
  band.position.copy(skinned.position);
  band.quaternion.copy(skinned.quaternion);
  band.scale.copy(skinned.scale);
  band.bindMode = skinned.bindMode;
  band.bind(skinned.skeleton, skinned.bindMatrix);
  band.frustumCulled = false;
  return band;
}

function restOf(skinned: SkinnedMesh, bone: Bone): Matrix4 {
  return skinned.skeleton.boneInverses[skinned.skeleton.bones.indexOf(bone)]!.clone().invert();
}
