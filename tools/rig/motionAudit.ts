// Measures each character with its weapon in motion, with the game's own CharacterView: idle, walk, run and crouch at
// game speeds. Prints numbers only, no verdict. No browser and no Blender.
//
//   node tools/rig/motion_audit.ts [character:weapon ...]
//
// head / barrel: degrees up from the aim. yaw: degrees of the barrel to the left of the aim. slide: speed of a foot on
// the ground in m/s (0 is a foot that keeps its place). overlaps: body or weapon parts inside each other and joints
// past their limits, worst of 8 moments (poseCheck.ts).
import { Quaternion, SkinnedMesh, Vector3 } from "three";
import { getCharacter, getWeapon } from "@kit/sim";
import type { RemotePlayer } from "@kit/sim";
import { CharacterView } from "../../packages/client/src/view/characterView.ts";
import { checkFigure } from "../../packages/client/src/view/poseProbe.ts";
import { armed } from "../grip/armed.ts";
import { loadGlb } from "../grip/glb.ts";
import { gameFolder } from "../build/gameFolder.ts";

const MODELS = `${gameFolder}/assets/models/`;
const DEG = 180 / Math.PI;
const FRAMES = 120;
/** A foot this near its lowest point is on the ground, in meters. */
const CONTACT = 0.015;
const named = process.argv.slice(2);
const pairs = named.length ? named : armed().map(({ character, weapon }) => `${character}:${weapon}`);
const states: [string, number, number][] = [["idle", 0, 0], ["walk", 1.8, 0], ["walk", 2.4, 0], ["run", 3, 0], ["run", 6, 0], ["crouch", 0, 1], ["crouch", 3.3, 1]];
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / Math.max(1, values.length);

for (const pair of pairs) {
  const [character, weapon] = pair.split(":") as [string, string];
  const body = await loadGlb(`${MODELS}${getCharacter(character).model}.glb`);
  const model = (await loadGlb(`${MODELS}${getWeapon(weapon).model}.glb`)).scene;
  model.updateMatrixWorld(true);
  const point = (name: string) => model.getObjectByName(name)?.getWorldPosition(new Vector3()) ?? new Vector3();
  const found = { key: weapon, model: { scene: model, animations: [] }, leftGrip: point("grip_l"), muzzle: point("muzzle") };
  for (const [state, speed, crouch] of states) {
    const view = new CharacterView(body, () => found);
    const player = { id: 1, character, weapon, x: 0, y: 0, z: 0, vx: 0, vz: -speed, onGround: true, yaw: 0, pitch: 0, crouch, alive: true, health: 100, reloadTicks: 0 };
    let mesh: SkinnedMesh | undefined;
    view.root.traverse((object) => {
      if (!mesh && object instanceof SkinnedMesh) mesh = object;
    });
    const { bones, boneInverses } = mesh!.skeleton;
    const head = bones.findIndex(({ name }) => name === "Head");
    const headRest = new Quaternion().setFromRotationMatrix(boneInverses[head]!);
    for (let i = 0; i < 60; i += 1) view.update(player as RemotePlayer, 1 / 60);
    const heads: number[] = [];
    const barrels: number[] = [];
    const yaws: number[] = [];
    const feet: Vector3[][] = [];
    const worst = new Map<string, [number, string]>();
    for (let i = 0; i < FRAMES; i += 1) {
      player.z -= speed / 60;
      view.update(player as RemotePlayer, 1 / 60);
      view.root.updateMatrixWorld(true);
      const face = new Vector3(0, 0, -1).applyQuaternion(mesh!.getWorldQuaternion(new Quaternion()).invert()).applyQuaternion(headRest).applyQuaternion(bones[head]!.getWorldQuaternion(new Quaternion()));
      const barrel = new Vector3(0, 0, -1).applyQuaternion(view.muzzleObject().getWorldQuaternion(new Quaternion()));
      heads.push(Math.asin(face.y) * DEG);
      barrels.push(Math.asin(barrel.y) * DEG);
      yaws.push(Math.atan2(-barrel.x, -barrel.z) * DEG);
      feet.push(["ball_l", "ball_r"].map((name) => view.root.getObjectByName(name)!.getWorldPosition(new Vector3())));
      if (i % (FRAMES / 8) !== 0) continue;
      for (const line of checkFigure(character, view.root).failures) {
        if (line.includes("skin")) continue;
        const key = line.replace(/-?[\d.]+/g, "#");
        const value = Math.abs(Number(/-?[\d.]+/.exec(line)?.[0] ?? 0));
        if (value > (worst.get(key)?.[0] ?? -1)) worst.set(key, [value, line]);
      }
    }
    const slides: number[] = [];
    for (const side of [0, 1]) {
      const ground = Math.min(...feet.map((pair) => pair[side]!.y)) + CONTACT;
      for (let i = 1; i < feet.length; i += 1) {
        const [before, now] = [feet[i - 1]![side]!, feet[i]![side]!];
        if (before.y < ground && now.y < ground) slides.push(Math.hypot(now.x - before.x, now.z - before.z) * 60);
      }
    }
    console.log(`${pair} ${state} ${speed} m/s | head ${mean(heads).toFixed(0)} barrel ${mean(barrels).toFixed(0)} yaw ${mean(yaws).toFixed(0)} slide ${mean(slides).toFixed(2)} | ${[...worst.values()].map(([, line]) => line).join("; ") || "no overlaps"}`);
  }
}
