import { AnimationClip, Bone, BoxGeometry, Float32BufferAttribute, Group, MeshLambertMaterial, Quaternion, QuaternionKeyframeTrack, Skeleton, SkinnedMesh } from "three";
import { describe, expect, it } from "vitest";
import type { RemotePlayer } from "@kit/sim";
import { CharacterView } from "./characterView.ts";
import type { Model } from "./models.ts";
import { rig } from "./rig.ts";

/**
 * A small model on the shared rig: each bone 10 cm above its parent, and each clip holds the spine still.
 * A still bone is the case that three.js does not write again in each frame.
 */
function stillModel(): Model {
  const bones = new Map<string, Bone>();
  for (const info of rig.bones) {
    const bone = new Bone();
    bone.name = info.name;
    bone.position.y = info.parent === null ? 0 : 0.1;
    bones.set(info.name, bone);
    if (info.parent !== null) bones.get(info.parent)!.add(bone);
  }
  const geometry = new BoxGeometry(0.3, 1.8, 0.3);
  const count = geometry.getAttribute("position").count;
  geometry.setAttribute("skinIndex", new Float32BufferAttribute(new Array(count * 4).fill(0), 4));
  geometry.setAttribute("skinWeight", new Float32BufferAttribute(Array.from({ length: count * 4 }, (_, i) => (i % 4 === 0 ? 1 : 0)), 4));
  const mesh = new SkinnedMesh(geometry, new MeshLambertMaterial());
  const root = bones.get("root")!;
  mesh.add(root);
  mesh.bind(new Skeleton([...bones.values()]));
  const scene = new Group();
  scene.add(mesh);
  const still = new Quaternion().toArray();
  const animations = rig.clips.map(
    (clip) =>
      new AnimationClip(clip.name, 1, [
        new QuaternionKeyframeTrack("spine_03.quaternion", [0, 1], [...still, ...still]),
        new QuaternionKeyframeTrack("Head.quaternion", [0, 1], [...still, ...still]),
      ]),
  );
  return { scene, animations };
}

const guard: RemotePlayer = {
  id: 10_003,
  character: "opponent",
  weapon: "blaster",
  x: 0,
  y: 0,
  z: 0,
  vx: 0,
  vz: 0,
  onGround: true,
  yaw: 0,
  pitch: 0.3,
  crouch: 0,
  alive: true,
  health: 100,
  reloadTicks: 0,
};

function turnOf(view: CharacterView, name: string): Quaternion {
  const bone = view.root.getObjectByName(name)!;
  view.root.updateWorldMatrix(true, true);
  return bone.getWorldQuaternion(new Quaternion());
}

describe("CharacterView", () => {
  it("keeps the upper body still in idle: the variation and the aim turns do not add up from frame to frame", () => {
    const view = new CharacterView(stillModel(), () => null, guard.id, "#e3ebd6");
    view.update(guard, 1 / 60);
    const spine = turnOf(view, "spine_03");
    const head = turnOf(view, "Head");
    for (let frame = 0; frame < 600; frame += 1) view.update(guard, 1 / 60);
    const degrees = (a: Quaternion, b: Quaternion) => (a.angleTo(b) * 180) / Math.PI;
    expect(view.clip).toBe("idle");
    expect(degrees(turnOf(view, "spine_03"), spine)).toBeLessThan(0.5);
    expect(degrees(turnOf(view, "Head"), head)).toBeLessThan(0.5);
  });

  it("gives a seeded character a different posture than a character without a seed", () => {
    const plain = new CharacterView(stillModel(), () => null);
    const varied = new CharacterView(stillModel(), () => null, guard.id);
    plain.update(guard, 1 / 60);
    varied.update(guard, 1 / 60);
    expect(turnOf(varied, "Head").angleTo(turnOf(plain, "Head"))).toBeGreaterThan(0.01);
  });

  it("lowers the weapon of a calm guard, lets it look around, and raises the weapon fast when the guard notices a player", () => {
    const view = new CharacterView(stillModel(), () => null, guard.id);
    const alert = { ...guard, bot: true as const };
    const calm = { ...alert, calm: true as const };
    view.update(alert, 1 / 60);
    const up = view.bonePosition("hand_r");
    const heads: Quaternion[] = [];
    for (let frame = 0; frame < 60 * 12; frame += 1) {
      view.update(calm, 1 / 60);
      if (frame % 30 === 0) heads.push(turnOf(view, "Head"));
    }
    expect(view.calm).toBe(1);
    expect(view.bonePosition("hand_r")[1]).toBeLessThan(up[1] - 0.2);
    // The head looks in more than one direction in 12 seconds.
    const widest = Math.max(...heads.map((head) => (head.angleTo(heads[0]!) * 180) / Math.PI));
    expect(widest).toBeGreaterThan(20);
    // The weapon is up again within `calm.raiseSeconds` (0.2 s).
    for (let frame = 0; frame < 15; frame += 1) view.update(alert, 1 / 60);
    expect(view.calm).toBe(0);
    view.bonePosition("hand_r").forEach((value, i) => expect(value).toBeCloseTo(up[i]!, 3));
  });
});
