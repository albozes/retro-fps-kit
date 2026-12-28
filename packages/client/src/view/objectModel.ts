import { Group, Mesh, MeshLambertMaterial, Quaternion, Vector3 } from "three";
import type { Color, Object3D } from "three";
import type { ObjectState, Vec3 } from "@kit/sim";
import { copyMaterial, fillBackInHeadset } from "./materials.ts";
import { loadModel } from "./models.ts";
import { TankGlass } from "./tankGlass.ts";

export interface ObjectModelSettings {
  readonly id: string;
  readonly min: Vec3;
  readonly max: Vec3;
  readonly model: string;
  readonly turn: number;
  readonly work: number;
  /** It is done by itself, so a player can never use it. */
  readonly auto: boolean;
  readonly pauseSeconds: number;
  readonly slideSeconds: number;
  /** `done`: the color of the state light after the work. Without it, the light goes out. */
  readonly colors: { readonly ready: Color; readonly locked: Color; readonly done: Color | undefined };
}

/** How far a lever leans to each side without `lean`, in degrees. */
const LEAN = 40;

/**
 * An object of a level with its own model (`model` in view/objects.json). The origin of the model is the middle of the
 * bottom of the box. The model has its long side along x. The game turns it when the box is longer along z.
 * - `MOVE_<n>` with the property `move` [x, y, z] in Blender meters: moves so far when the object is done (a door leaf).
 *   With the property `turn` [x, y, z] in degrees, it also turns around that axis: a hand wheel, a nut.
 *   With the property `follows` = 1, it moves together with the work: a pipe that closes while the player repairs it.
 * - `LEVER_<n>` with `lean` in degrees: swings around its own x axis with each press, to the other side and back.
 * - `TANK_<n>`: a glass with moving liquid behind it (tankGlass.ts). It wakes up when the object is done.
 * - A material `state_<name>` shines in the color of the state: ready, locked or done.
 */
export class ObjectModel {
  readonly group = new Group();
  private readonly settings: ObjectModelSettings;
  private readonly lights: MeshLambertMaterial[] = [];
  private readonly moving: { readonly part: Object3D; readonly from: Vector3; readonly by: Vector3; readonly stood: Quaternion; readonly axis: Vector3; readonly angle: number; readonly follows: boolean }[] = [];
  private readonly levers: { readonly part: Object3D; readonly from: number; readonly lean: number }[] = [];
  private readonly tanks: TankGlass[] = [];
  private open = 0;
  private shownWork = 0;
  private since = Infinity;

  constructor(settings: ObjectModelSettings, onError: (message: string) => void) {
    this.settings = settings;
    const { id, min, max, model, turn } = settings;
    this.group.name = id;
    this.group.position.set((min[0] + max[0]) / 2, min[1], (min[2] + max[2]) / 2);
    this.group.rotation.y = (max[2] - min[2] > max[0] - min[0] ? Math.PI / 2 : 0) + (turn * Math.PI) / 180;
    loadModel(model)
      .then(({ scene }) => this.take(scene.clone()))
      .catch((error: unknown) => {
        console.error(error);
        onError(`The object "${id}": ${(error as Error).message}`);
      });
  }

  private take(scene: Object3D): void {
    const own = new Map<unknown, MeshLambertMaterial>();
    const named = (part: Object3D, key: string, fallback?: unknown): unknown => part.userData[key] ?? fallback;
    // A mesh with several materials comes in as a group with one child for each: MOVE_a has the children MOVE_a_1, MOVE_a_2.
    const starts = (part: Object3D, prefix: string) => part.name.startsWith(prefix) && !part.parent?.name.startsWith(prefix);
    scene.traverse((part) => {
      if (starts(part, "MOVE_")) {
        const move = named(part, "move") as readonly number[] | undefined;
        if (move?.length !== 3) throw new Error(`"${part.name}" in "${this.settings.model}" needs the custom property "move" with three numbers in meters.`);
        const turn = (named(part, "turn") as readonly number[] | undefined) ?? [0, 0, 0];
        if (turn.length !== 3) throw new Error(`The custom property "turn" of "${part.name}" in "${this.settings.model}" needs three numbers in degrees.`);
        const axis = new Vector3(turn[0], turn[2], -turn[1]!);
        const angle = (axis.length() * Math.PI) / 180;
        this.moving.push({ part, from: part.position.clone(), by: new Vector3(move[0], move[2], -move[1]!), stood: part.quaternion.clone(), axis: axis.normalize(), angle, follows: Boolean(named(part, "follows")) });
      }
      if (starts(part, "LEVER_")) this.levers.push({ part, from: part.rotation.x, lean: (Number(named(part, "lean", LEAN)) * Math.PI) / 180 });
      if (part instanceof Mesh && part.name.startsWith("TANK_")) {
        const { locked, done } = this.settings.colors;
        if (!done) throw new Error(`"${part.name}" in "${this.settings.model}" needs a "doneColor" of its object kind in view/objects.json: the color of the liquid.`);
        this.tanks.push(new TankGlass(part, { waiting: locked, done }));
        return;
      }
      if (!(part instanceof Mesh) || Array.isArray(part.material) || !part.material.name.startsWith("state_")) return;
      // Two doors with one model have different states.
      if (!own.has(part.material)) own.set(part.material, copyMaterial(part.material as MeshLambertMaterial));
      part.material = own.get(part.material);
    });
    this.lights.push(...own.values());
    scene.traverse((part) => {
      if (part instanceof Mesh) for (const material of [part.material].flat()) if (material instanceof MeshLambertMaterial) fillBackInHeadset(material);
    });
    this.group.add(scene);
  }

  /** `shut`: a camera moment closes it again, only in the picture. */
  update(seconds: number, state: ObjectState | undefined, ready: boolean, shut = false): void {
    const { auto, colors, pauseSeconds, slideSeconds } = this.settings;
    for (const { emissive } of this.lights) {
      if (!state?.done) emissive.copy(!auto && ready ? colors.ready : colors.locked);
      else if (colors.done) emissive.copy(colors.done);
      else emissive.set(0);
    }
    for (const tank of this.tanks) tank.update(seconds, state?.done === true);
    this.open = !state?.done ? 0 : shut ? Math.max(0, this.open - seconds / slideSeconds) : Math.min(1, this.open + seconds / slideSeconds);
    const share = this.open * this.open * (3 - 2 * this.open);
    const work = state?.work ?? 0;
    const worked = state?.done ? 1 : this.settings.work > 0 ? work / this.settings.work : 0;
    for (const { part, from, by, stood, axis, angle, follows } of this.moving) {
      const now = follows ? worked : share;
      part.position.copy(from).addScaledVector(by, now);
      if (angle) part.quaternion.setFromAxisAngle(axis, angle * now).multiply(stood);
    }
    if (work > this.shownWork) this.since = 0;
    this.shownWork = work;
    this.since += seconds;
    // One press is one stroke: to the other side and back.
    for (const { part, from, lean } of this.levers) part.rotation.x = from + lean * Math.cos(Math.min(1, this.since / pauseSeconds) * Math.PI * 2);
  }

  /** The geometry and the pictures stay in the cache of the models. */
  dispose(): void {
    for (const material of this.lights) material.dispose();
    for (const tank of this.tanks) tank.dispose();
  }
}
