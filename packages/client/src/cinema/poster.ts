import { AnimationMixer, Box3, DirectionalLight, Euler, Group, HemisphereLight, PCFSoftShadowMap, PerspectiveCamera, Plane, Quaternion, Scene, Mesh, Vector3, WebGLRenderer } from "three";
import type { Object3D } from "three";
import animation from "../data/animation.json" with { type: "json" };
import cast from "@game/data/view/cast.json" with { type: "json" };
import { CastPoser } from "../ui/castPose.ts";
import type { CastPose } from "../ui/castPose.ts";
import { loadCharacterSkin, withCharacterSkin } from "../view/characterSkin.ts";
import { CharacterView } from "../view/characterView.ts";
import { withoutSnap } from "../view/materials.ts";
import { loadModel } from "../view/models.ts";
import { checkFigure } from "../view/poseProbe.ts";
import { loadWeaponModel, weaponLook } from "../view/weaponModel.ts";
import { getCharacter } from "@kit/sim";
import { clientModules } from "../module.ts";

/**
 * Draws one still picture from the models of the game. Each layer is a model with its own
 * camera and light. The layers go on top of each other in the order of the file. A figure can carry an animal.
 */
type V3 = [number, number, number];
export interface PosterLight { sky: string; ground: string; ambient: number; key: string; keyPower: number; keyFrom: V3; rim: string; rimPower: number; rimFrom: V3 }
export interface PosterLayer {
  id: string;
  /** The layer also shows in front of a finished picture (`--art` of the picture tool). */
  front?: boolean;
  /** The model file and the name patterns of the nodes that show. `box` cuts the model to a part of the level [min, max]. */
  model?: string;
  nodes?: string;
  box?: [V3, V3];
  /** Things that a module of the game adds to the model (`ClientModule.still`). */
  extra?: Readonly<Record<string, unknown>>;
  /** Moves the parts whose name has this text along z, for example a wagon behind the engine. */
  behind?: Record<string, number>;
  /** Or a figure with a cast pose, with an animal or a thing at a place of the figure space. */
  figure?: { character: string; weapon: string; yaw: number; pose?: CastPose; aimPitch?: number; rider?: { model: string; skin?: string; on?: string; at: V3; turn: V3; clip: string; time: number; scale: number } };
  /** The camera: the turn around the model, the height angle, the point it looks at (figure layers) and the field of view. */
  yaw: number;
  pitch: number;
  roll?: number;
  fov: number;
  look?: V3;
  /** Meters that fit in the height of the layer. Without it, the model fits. */
  meters?: number;
  /** The place in the picture: the center and the height in pixels of the picture. */
  at: [number, number];
  height: number;
  flip?: boolean;
  /** The layer shows only inside this polygon of picture pixels. */
  clip?: [number, number][];
  light?: Partial<PosterLight>;
  shadow?: string;
  /** The layer fades from full to nothing between these points of the picture. More than one fade is possible. */
  fade?: { from: [number, number]; to: [number, number] }[];
  /** Air between the camera and the layer: a color over the model, from the first point (`amount`) to the second (none). */
  haze?: { color: string; amount: number; from: [number, number]; to: [number, number] };
  filter?: string;
}
export interface PosterData { size: [number, number]; scale: number; light: PosterLight; layers: PosterLayer[]; only?: string }

const DEGREES = Math.PI / 180;
const canvas = document.getElementById("poster") as HTMLCanvasElement;
const gl = document.createElement("canvas");
const renderer = new WebGLRenderer({ canvas: gl, alpha: true, antialias: true, preserveDrawingBuffer: true });
renderer.setClearColor(0, 0);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = PCFSoftShadowMap;

async function modelOf(layer: PosterLayer): Promise<Object3D> {
  const model = await loadModel(layer.model!);
  const shown = new RegExp(layer.nodes ?? ".");
  const group = new Group();
  model.scene.updateWorldMatrix(true, true);
  model.scene.traverse((part) => {
    if (!(part instanceof Mesh) || !shown.test(part.name) && !(part.parent && shown.test(part.parent.name))) return;
    if (/^COL_|^decal_|^fx_|halo/.test(part.name) || /halo/.test(part.parent?.name ?? "")) return;
    const copy = part.clone(false);
    part.matrixWorld.decompose(copy.position, copy.quaternion, copy.scale);
    for (const [text, meters] of Object.entries(layer.behind ?? {})) if ((part.name + (part.parent?.name ?? "")).includes(text)) copy.position.z += meters;
    group.add(copy);
  });
  if (group.children.length === 0) throw new Error(`The layer "${layer.id}" shows no part of ${layer.model}.`);
  if (layer.extra) {
    const added = clientModules().flatMap(({ still }) => still?.(layer.extra!) ?? []);
    if (added.length === 0) throw new Error(`No module of the game knows the extra of the layer "${layer.id}".`);
    group.add(...added);
  }
  return group;
}

async function figureOf(layer: PosterLayer): Promise<Object3D> {
  const { character, weapon, pose, yaw, rider, aimPitch = 0 } = layer.figure!;
  const data = getCharacter(character);
  const model = await loadModel(data.model);
  const skinned = data.skin === undefined ? model : withCharacterSkin(model, await loadCharacterSkin(data.skin));
  const weaponModel = await loadWeaponModel(weapon, weaponLook(weapon, character));
  const view = new CharacterView(skinned, () => weaponModel);
  const poser = new CastPoser(view.root);
  const state = { id: 0, character, weapon, x: 0, y: 0, z: 0, vx: 0, vz: 0, onGround: true, yaw: yaw * DEGREES, pitch: aimPitch * DEGREES, alive: true, health: 100, reloadTicks: 0 };
  for (let step = 0; step < 24; step += 1) {
    view.update(state, step === 0 ? 0.6 : 0);
    // Without a pose, the figure aims as in the game.
    if (!pose) continue;
    poser.apply(pose, animation.gun.twistShare, false);
    if (poser.clear(checkFigure(character, view.root), cast.clearance)) break;
  }
  const group = new Group();
  group.add(view.root);
  // Only the rider throws a shadow. The gun would draw a black bar over the face.
  view.root.traverse((part) => (part.castShadow = false));
  if (rider) {
    const file = await loadModel(rider.model);
    const animal = (rider.skin === undefined ? file : withCharacterSkin(file, await loadCharacterSkin(rider.skin))).scene;
    const clip = file.animations.find((one) => one.name === rider.clip);
    if (!clip) throw new Error(`The rider has no clip ${rider.clip}.`);
    const mixer = new AnimationMixer(animal);
    mixer.clipAction(clip).play();
    mixer.setTime(rider.time);
    // Picture space: x to the right, z to the camera. The figure turns, the rider does not.
    // `on`: a bone of the figure. Then `at` counts from this bone.
    animal.position.set(...rider.at);
    if (rider.on) {
      const seat = view.root.getObjectByName(rider.on);
      if (!seat) throw new Error(`The figure has no bone ${rider.on}.`);
      view.root.updateWorldMatrix(true, true);
      animal.position.add(seat.getWorldPosition(new Vector3()));
    }
    animal.quaternion.setFromEuler(new Euler(...(rider.turn.map((degrees) => degrees * DEGREES) as V3), "YXZ"));
    animal.scale.setScalar(rider.scale);
    group.add(animal);
  }
  return group;
}

const ready = new Map<string, Object3D>();

async function draw(data: PosterData): Promise<Record<string, unknown>> {
  const [width, height] = data.size;
  canvas.width = width * data.scale;
  canvas.height = height * data.scale;
  const pen = canvas.getContext("2d")!;
  const report: Record<string, unknown> = {};
  for (const layer of data.layers) {
    if (data.only && layer.id !== data.only) continue;
    const id = JSON.stringify([layer.model, layer.nodes, layer.figure]);
    let object = ready.get(id);
    if (!object) ready.set(id, (object = await (layer.figure ? figureOf(layer) : modelOf(layer))));
    const scene = new Scene();
    scene.add(object);
    const box = layer.box ? new Box3(new Vector3(...layer.box[0]), new Vector3(...layer.box[1])) : new Box3().setFromObject(object, true);
    report[layer.id] = [box.min.toArray(), box.max.toArray()].map((p) => p.map((v) => Math.round(v * 100) / 100));
    renderer.clippingPlanes = layer.box
      ? [new Plane(new Vector3(1, 0, 0), -box.min.x), new Plane(new Vector3(-1, 0, 0), box.max.x), new Plane(new Vector3(0, 1, 0), -box.min.y), new Plane(new Vector3(0, -1, 0), box.max.y), new Plane(new Vector3(0, 0, 1), -box.min.z), new Plane(new Vector3(0, 0, -1), box.max.z)]
      : [];
    const look = layer.look ? new Vector3(...layer.look) : box.getCenter(new Vector3());
    const turn = new Quaternion().setFromEuler(new Euler(-layer.pitch * DEGREES, layer.yaw * DEGREES, 0, "YXZ"));
    // The layer is a square. A model without `meters` fits into it.
    const meters = layer.meters ?? box.getSize(new Vector3()).length();
    const camera = new PerspectiveCamera(layer.fov, 1, 0.05, 400);
    camera.position.copy(look).add(new Vector3(0, 0, meters / 2 / Math.tan((layer.fov / 2) * DEGREES)).applyQuaternion(turn));
    camera.quaternion.copy(turn).multiply(new Quaternion().setFromEuler(new Euler(0, 0, (layer.roll ?? 0) * DEGREES)));
    // The light turns with the camera: x right, y up, z to the camera.
    const light = { ...data.light, ...layer.light };
    const lamp = (color: string, power: number, from: V3) => {
      const one = new DirectionalLight(color, power);
      one.position.set(...from).applyQuaternion(turn).add(look);
      one.target.position.copy(look);
      scene.add(one, one.target);
      return one;
    };
    scene.add(new HemisphereLight(light.sky, light.ground, light.ambient));
    const key = lamp(light.key, light.keyPower, light.keyFrom);
    if (layer.figure) {
      // A rider throws a shadow on the shoulder.
      key.castShadow = true;
      key.shadow.mapSize.set(2048, 2048);
      Object.assign(key.shadow.camera, { left: -1.2, right: 1.2, top: 1.2, bottom: -1.2, near: 0.1, far: 12 });
      key.shadow.bias = -0.0015;
      key.shadow.normalBias = 0.01;
      key.shadow.radius = 5;
    }
    lamp(light.rim, light.rimPower, light.rimFrom);
    const side = Math.round(layer.height * data.scale);
    renderer.setSize(side, side, false);
    withoutSnap(() => renderer.render(scene, camera));
    // The model gets its place, its air and its fades on its own sheet. Then the sheet goes on the picture.
    const sheet = document.createElement("canvas");
    Object.assign(sheet, { width: canvas.width, height: canvas.height });
    const ink = sheet.getContext("2d")!;
    ink.imageSmoothingEnabled = false;
    ink.save();
    ink.translate(layer.at[0] * data.scale, layer.at[1] * data.scale);
    if (layer.flip) ink.scale(-1, 1);
    ink.drawImage(gl, -side / 2, -side / 2);
    ink.restore();
    const gradient = (from: [number, number], to: [number, number], first: string, last: string) => {
      const line = ink.createLinearGradient(from[0] * data.scale, from[1] * data.scale, to[0] * data.scale, to[1] * data.scale);
      line.addColorStop(0, first);
      line.addColorStop(1, last);
      ink.fillStyle = line;
      ink.fillRect(0, 0, sheet.width, sheet.height);
    };
    if (layer.haze) {
      ink.globalCompositeOperation = "source-atop";
      ink.globalAlpha = layer.haze.amount;
      gradient(layer.haze.from, layer.haze.to, layer.haze.color, `${layer.haze.color}00`);
      ink.globalAlpha = 1;
    }
    ink.globalCompositeOperation = "destination-in";
    for (const fade of layer.fade ?? []) gradient(fade.from, fade.to, "#000000ff", "#00000000");
    pen.save();
    if (layer.shadow) Object.assign(pen, { shadowColor: layer.shadow, shadowBlur: 24 * data.scale, shadowOffsetX: 6 * data.scale, shadowOffsetY: 12 * data.scale });
    if (layer.clip) {
      pen.beginPath();
      for (const [x, y] of layer.clip) pen.lineTo(x * data.scale, y * data.scale);
      pen.clip();
    }
    if (layer.filter) pen.filter = layer.filter;
    pen.drawImage(sheet, 0, 0);
    pen.restore();
  }
  return report;
}

export interface PosterPage { draw(data: PosterData): Promise<Record<string, unknown>> }
Object.assign(window, { poster: { draw } satisfies PosterPage });
