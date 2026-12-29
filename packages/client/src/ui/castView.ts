import { DirectionalLight, Fog, HemisphereLight, PerspectiveCamera, Scene, Vector3, WebGLRenderer } from "three";
import { getCharacter, getWeapon } from "@kit/sim";
import type { RemotePlayer } from "@kit/sim";
import animation from "../data/animation.json" with { type: "json" };
import { characterChoices } from "./loadout.ts";
import cast from "@game/data/view/cast.json" with { type: "json" };
import { loadCharacterSkin, withCharacterSkin } from "../view/characterSkin.ts";
import { CharacterView } from "../view/characterView.ts";
import { withoutSnap } from "../view/materials.ts";
import { loadModel } from "../view/models.ts";
import type { PoseReport, PoseSample } from "../view/poseCheck.ts";
import { checkFigure, poseSampleOf } from "../view/poseProbe.ts";
import type { Model } from "../view/models.ts";
import { loadWeaponModel, weaponLook } from "../view/weaponModel.ts";
import type { WeaponModel } from "../view/weaponModel.ts";
import { CastPoser, castHoldOf, readPoses } from "./castPose.ts";
import type { CastPose } from "./castPose.ts";
import { inReach, lineupPlace } from "./lineup.ts";
import { weaponIconUrl } from "./weaponIcon.ts";

const poses = readPoses(cast.poses);
if (poses.length === 0) throw new Error("cast.json: poses needs at least one pose.");
const poseNames: Readonly<Record<string, string>> = cast.poseOf;
for (const [character, name] of Object.entries(poseNames)) {
  if (!poses.some((pose) => pose.name === name)) throw new Error(`cast.json: the pose "${name}" of "${character}" does not exist.`);
}

// Debug launch flag `castPose=<pose name>`: each figure stands in this pose (pose previews).
const forcedPose = poses.find((pose) => pose.name === new URLSearchParams(location.search).get("castPose"));
// Debug launch flag `castAll`: all figures load and pose, also the ones out of the picture (the pose measurements).
const forcedAll = new URLSearchParams(location.search).has("castAll");
/** The poses for characters without `poseOf`, so a new pose in cast.json does not change their stances. */
const pool = cast.pool.map((name) => {
  const pose = poses.find((candidate) => candidate.name === name);
  if (!pose) throw new Error(`cast.json: the pool pose "${name}" does not exist.`);
  return pose;
});

/** The pose of a character (`poseOf` in cast.json). A character without one gets a pool pose by its place in the lineup. */
function poseOf(character: string, index: number): CastPose {
  if (forcedPose) return forcedPose;
  const name = poseNames[character];
  if (name === undefined) return pool[index % pool.length]!;
  return poses.find((candidate) => candidate.name === name)!;
}

const point = new Vector3();

/** Milliseconds of work in one background slice when the browser has no idle callback (Safari). */
const SLICE_MS = 8;
/**
 * Milliseconds of clearance work in one frame of the open mission page. Each clearance step runs a pose check of about 6 ms.
 * The chosen figure always gets its step. The others get steps in the order of their distance to it.
 */
const CLEAR_BUDGET_MS = 10;
/** A clearance stops when the arms come out of the body by less than this in `STUCK_STEPS` steps (meters). */
const STUCK_PROGRESS = 0.0001;
const STUCK_STEPS = 6;
const ARM = /^(upperarm|forearm|hand)_[lr]$/;

/** The deepest place of each arm inside the body, in meters, as the clearance of castPose.ts sees it. */
function armDepths(report: PoseReport): { r: number; l: number } {
  const depths = { r: 0, l: 0 };
  for (const p of report.penetrations) {
    const [inner, outer] = p.pair.split(" in ") as [string, string];
    const arm = ARM.test(inner) && !ARM.test(outer) ? inner : ARM.test(outer) && !ARM.test(inner) ? outer : undefined;
    if (!arm) continue;
    const side = arm.endsWith("_r") ? "r" : "l";
    depths[side] = Math.max(depths[side], p.maxDepth);
  }
  return depths;
}

/** Runs `work` when the main thread is idle. `budget` gives the milliseconds left in this idle period. */
function whenIdle(work: (budget: () => number) => void): void {
  if ("requestIdleCallback" in window) {
    requestIdleCallback((deadline) => work(() => deadline.timeRemaining()), { timeout: 1000 });
    return;
  }
  setTimeout(() => {
    const end = performance.now() + SLICE_MS;
    work(() => end - performance.now());
  }, 50);
}

interface Figure {
  readonly id: string;
  view: CharacterView | undefined;
  poser: CastPoser | undefined;
  /** Frames left in which the poser moves the arms out of the body, and the weapon it did that for. */
  clearFrames: number;
  clearedFor: string | undefined;
  /** The arm depths of the last clearance steps, newest last. A clearance that makes no progress stops early. */
  depths: { r: number; l: number }[];
  /** The shown place. It moves toward the place in the lineup. */
  x: number;
  z: number;
  yaw: number;
}

/**
 * The cast on the open mission page: each character as a 3D model in its idle clip.
 * The chosen character stands in front with the chosen weapon. The others stand behind and fade into the ground.
 */
export class CastView {
  private costume = 0;
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(cast.camera.verticalFieldOfView, 1, 0.1, 40);
  private readonly figures: Figure[];
  private readonly models = new Map<string, Model | undefined>();
  private readonly weaponModels = new Map<string, WeaponModel | undefined>();
  private readonly modelLoads = new Map<string, Promise<void>>();
  private readonly weaponLoads = new Map<string, Promise<void>>();
  private preloading = false;
  private readonly onError: (message: string) => void;
  private chosen = 0;
  private weapon: string;
  private active = false;
  private lastTime: number | undefined;

  constructor(canvas: HTMLCanvasElement, character: string, weapon: string, onError: (message: string) => void) {
    this.onError = onError;
    const wanted = new URLSearchParams(location.search).get("castPose");
    if (wanted !== null && !forcedPose) onError(`The cast pose "${wanted}" does not exist in cast.json.`);
    this.weapon = weapon;
    this.renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true });
    this.renderer.setClearColor(0x000000, 0);
    // A headset wants a picture now: the clock of the page can stand still there (vr/pagePicture.ts).
    canvas.addEventListener("picture", (event) => {
      if (!this.active) return;
      const { detail } = event as CustomEvent<{ width: number; height: number; scale: number }>;
      this.resize(detail.width, detail.height, detail.scale);
      this.asked = true;
      this.draw(performance.now());
    });
    this.figures = characterChoices().map((id) => ({ id, view: undefined, poser: undefined, clearFrames: 0, clearedFor: undefined, depths: [], x: 0, z: 0, yaw: cast.lineup.frontYaw }));
    this.setChoice(character, weapon);
    this.figures.forEach((figure, index) => this.snap(figure, index));

    const { light, fog, camera } = cast;
    const key = new DirectionalLight("#ffffff", light.key);
    key.position.set(...(light.keyPosition as [number, number, number]));
    this.scene.add(new HemisphereLight(light.sky, light.ground, light.ambient), key);
    this.scene.fog = new Fog(fog.color, fog.near, fog.far);
    this.camera.position.set(...(camera.position as [number, number, number]));
    this.camera.lookAt(...(camera.target as [number, number, number]));
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.preloadWhenShown(canvas);
  }

  /**
   * The menu speed: the cast loads in the background as soon as the front
   * screens show, so the page opens with the cast in place. The front screens stay hidden in a test of the game
   * itself (`front=skip`), so these tests do not load the cast.
   */
  private preloadWhenShown(canvas: HTMLCanvasElement): void {
    const front = canvas.closest<HTMLElement>("#front");
    if (!front) return;
    const start = () => {
      if (front.hidden) return false;
      // The title art loads first. The cast loads after it, in idle time.
      if (document.readyState === "complete") whenIdle(() => this.preload());
      else window.addEventListener("load", () => whenIdle(() => this.preload()), { once: true });
      return true;
    };
    if (start()) return;
    const watch = new MutationObserver(() => {
      if (start()) watch.disconnect();
    });
    watch.observe(front, { attributes: true, attributeFilter: ["hidden"] });
  }

  /**
   * Loads the model and the start weapon of each figure. Then, in idle time, it builds the figures, poses them, moves
   * their hands out of the body (cast.json clearance) and compiles their shaders. Each call after the first does nothing.
   */
  preload(): void {
    if (this.preloading) return;
    this.preloading = true;
    const loads = this.near().flatMap((index) => {
      const figure = this.figures[index]!;
      return [this.loadCharacter(figure.id), this.loadWeapon(this.stand(figure, index).weapon, figure.id)];
    });
    void Promise.all(loads).then(() => this.warm(0));
  }

  /**
   * The figures that can show: the chosen one and its neighbors (cast.json `reach`). The fog and the edges of the page
   * hide the others, so their models do not load. They load when the choice comes near them. On the title screen only the
   * direct neighbors load (`titleReach`): they are in the picture when the page opens.
   */
  private near(): number[] {
    return forcedAll ? this.figures.map((_, index) => index) : inReach(this.chosen, this.figures.length, this.active ? cast.lineup.reach : cast.lineup.titleReach);
  }

  /** Builds and poses the near figures from place `next` on, in slices of idle time. At the end, it compiles the shaders. */
  private warm(next: number, tries = 0): void {
    // An open page builds the figures in its own frames.
    if (this.active) return;
    whenIdle((budget) => {
      if (this.active) return;
      const near = this.near();
      let place = next;
      let steps = tries;
      while (place < near.length && budget() > 1) {
        const index = near[place]!;
        steps += 1;
        // A figure without a weapon model (a load error) gets no more steps than an open page gives it.
        if (this.step(this.figures[index]!, index, 0) || steps > cast.clearance.frames + 1) {
          place += 1;
          steps = 0;
        }
      }
      if (place < near.length) return this.warm(place, steps);
      this.renderer.compileAsync(this.scene, this.camera).catch((error: unknown) => {
        console.error(error);
        this.onError(`The cast shaders did not compile: ${error instanceof Error ? error.message : String(error)}`);
      });
    });
  }

  /** The ids of the characters, in lineup order. */
  get characters(): readonly string[] {
    return this.figures.map((figure) => figure.id);
  }

  setChoice(character: string, weapon: string): void {
    const index = this.figures.findIndex((figure) => figure.id === character);
    if (index < 0) throw new Error(`The character "${character}" does not exist.`);
    this.chosen = index;
    this.weapon = weapon;
  }

  /** Dresses the cast in the costume color of the player in a room (`view/costume.ts`). 0: the normal look. */
  setCostume(costume: number): void {
    if (costume === this.costume) return;
    this.costume = costume;
    // The next frame makes the figures again, with the models that are loaded already.
    for (const figure of this.figures) {
      figure.view?.dispose();
      figure.view = figure.poser = figure.clearedFor = undefined;
      figure.depths = [];
    }
  }

  /** The cast moves and draws only while the front screens are open. */
  setActive(active: boolean): void {
    if (active === this.active) return;
    this.active = active;
    this.lastTime = undefined;
    if (active) requestAnimationFrame((time) => this.frame(time));
  }

  /** The picker icon of a weapon: a mask of its side view as a PNG data URL (`weaponIcon.ts`). */
  async weaponIcon(weapon: string): Promise<string> {
    const name = getWeapon(weapon).model;
    if (name === undefined) throw new Error(`The weapon "${weapon}" has no model for its icon.`);
    const model = await loadModel(name);
    return weaponIconUrl(this.renderer, model.scene);
  }

  /** The character nearest to a point on the canvas (client pixels), or `undefined` for a point outside. */
  pick(clientX: number, clientY: number): string | undefined {
    const box = this.renderer.domElement.getBoundingClientRect();
    if (clientX < box.left || clientX > box.right || clientY < box.top || clientY > box.bottom) return undefined;
    const x = ((clientX - box.left) / box.width) * 2 - 1;
    let best: { id: string; distance: number } | undefined;
    for (const figure of this.figures) {
      point.set(figure.x, 1, figure.z).project(this.camera);
      // Nearer figures win a tie: they stand in front.
      const distance = Math.abs(point.x - x) + point.z * 0.05;
      if (!best || distance < best.distance) best = { id: figure.id, distance };
    }
    return best?.id;
  }

  /**
   * Debug data for tests: the figures that show, with their weapons.
   * `poses` measures the pose of each shown figure with the pose check (view/poseProbe.ts). It takes about 10 ms for each figure.
   * `poseSample` gives the vertices of one figure, for close-up pictures (tools/rig/pose_views.py).
   */
  state(): {
    chosen: string;
    shown: { id: string; weapon: string | undefined; cleared: boolean }[];
    poses: () => PoseReport[];
    poseSample: (id: string) => PoseSample | undefined;
  } {
    return {
      chosen: this.figures[this.chosen]!.id,
      shown: this.figures
        .filter((figure) => figure.view)
        .map((figure) => ({ id: figure.id, weapon: figure.view!.weapon, cleared: figure.clearFrames === 0 && figure.clearedFor !== undefined })),
      poses: () => this.figures.filter((figure) => figure.view).map((figure) => checkFigure(figure.id, figure.view!.root)),
      poseSample: (id) => {
        const view = this.figures.find((figure) => figure.id === id)?.view;
        return view && poseSampleOf(id, view.root);
      },
    };
  }

  private snap(figure: Figure, index: number): void {
    const place = lineupPlace(index, this.chosen, this.figures.length, cast.lineup);
    Object.assign(figure, place);
  }

  /** The canvas has the size of a picture for a headset, not of the page. */
  private asked = false;

  private resize(wide = this.renderer.domElement.clientWidth, tall = this.renderer.domElement.clientHeight, ratio = Math.min(window.devicePixelRatio, cast.maxPixelRatio)): void {
    const width = Math.max(1, Math.round(wide * ratio));
    const height = Math.max(1, Math.round(tall * ratio));
    const canvas = this.renderer.domElement;
    if (canvas.width === width && canvas.height === height) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  private frame(time: number): void {
    if (!this.active) return;
    requestAnimationFrame((next) => this.frame(next));
    // In a headset, the menu there asks for each picture.
    if (document.body.dataset.headset !== undefined) return;
    if (this.asked) {
      this.asked = false;
      this.resize();
    }
    this.draw(time);
  }

  private draw(time: number): void {
    const seconds = this.lastTime === undefined ? 0 : Math.min(0.1, (time - this.lastTime) / 1000);
    this.lastTime = time;
    const step = 1 - Math.exp(-cast.lineup.moveRate * seconds);
    const clearUntil = performance.now() + CLEAR_BUDGET_MS;
    const near = new Set(this.near());
    const order = [...near, ...this.figures.map((_, index) => index).filter((index) => !near.has(index))];
    // The first figure that still clears always gets its step, so the far ends of the lineup do not wait forever.
    let clearedOne = false;
    for (const index of order) {
      const figure = this.figures[index]!;
      const place = lineupPlace(index, this.chosen, this.figures.length, cast.lineup);
      // A figure that goes around the end of the lineup jumps. It does not walk through the others.
      if (Math.abs(place.x - figure.x) > (this.figures.length / 2) * cast.lineup.spacing) Object.assign(figure, place);
      figure.x += (place.x - figure.x) * step;
      figure.z += (place.z - figure.z) * step;
      figure.yaw += (place.yaw - figure.yaw) * step;
      if (figure.view) figure.view.root.visible = near.has(index);
      if (!near.has(index)) continue;
      const mayClear = index === this.chosen || !clearedOne || performance.now() < clearUntil;
      if (mayClear && figure.clearFrames > 0) clearedOne = true;
      this.step(figure, index, seconds, mayClear);
    }
    // The cast stage is a full-size picture: no retro vertex snap.
    withoutSnap(() => this.renderer.render(this.scene, this.camera));
  }

  /**
   * One frame of one figure: the idle clip, the pose and the hands out of the body.
   * `mayClear` false skips the clearance step in this frame. Returns `true` when the figure has its model and needs no
   * more clearance steps.
   */
  private step(figure: Figure, index: number, seconds: number, mayClear = true): boolean {
    figure.view ??= this.createView(figure.id);
    if (!figure.view) return true;
    const pose = poseOf(figure.id, index);
    const held = this.stand(figure, index).weapon;
    const twoHands = getWeapon(held).hands === 2;
    // The poser exists before the first update: the hold of a two-hand weapon leans the body through it.
    figure.poser ??= new CastPoser(figure.view.root);
    figure.view.castHold = twoHands ? castHoldOf(pose, animation.calm.twoHandPitchDegrees, figure.poser) : undefined;
    figure.view.update(this.stand(figure, index), seconds);
    // Each character stands in its own pose, with the weapon down at its side.
    figure.poser.apply(pose, animation.gun.twistShare, twoHands);
    const weapon = figure.view.weapon;
    // The hand places of a pose suit an average body. The pose check moves them out of a wider body (cast.json clearance).
    if (figure.clearedFor !== weapon) {
      figure.clearedFor = weapon;
      figure.clearFrames = cast.clearance.frames;
      figure.depths = [];
    }
    if (figure.clearFrames > 0 && mayClear) {
      const report = checkFigure(figure.id, figure.view.root);
      const clear = figure.poser.clear(report, cast.clearance);
      figure.clearFrames = clear || this.stuck(figure, armDepths(report)) ? 0 : figure.clearFrames - 1;
    }
    return figure.clearFrames === 0 && figure.view.weapon !== undefined;
  }

  /**
   * True when each arm that is still too deep came out by less than `STUCK_PROGRESS` in the last `STUCK_STEPS` steps.
   * Its hand move is then at `maxMove`, or the push does not move it out: more steps give the same pose.
   */
  private stuck(figure: Figure, now: { r: number; l: number }): boolean {
    figure.depths.push(now);
    if (figure.depths.length <= STUCK_STEPS) return false;
    const before = figure.depths[figure.depths.length - 1 - STUCK_STEPS]!;
    return (["r", "l"] as const).every((side) => now[side] <= cast.clearance.depth || before[side] - now[side] < STUCK_PROGRESS);
  }

  /** A player state that stands still, so the character plays its idle clip. */
  private stand(figure: Figure, index: number): RemotePlayer {
    const weapon = index === this.chosen ? this.weapon : getCharacter(figure.id).weapon;
    return {
      id: index,
      character: figure.id,
      weapon,
      x: figure.x,
      y: 0,
      z: figure.z,
      vx: 0,
      vz: 0,
      onGround: true,
      yaw: figure.yaw,
      pitch: 0,
      alive: true,
      health: 100,
      reloadTicks: 0,
    };
  }

  private createView(character: string): CharacterView | undefined {
    const model = this.characterModel(character);
    if (!model) return undefined;
    try {
      const view = new CharacterView(model, (weapon, owner) => this.weaponModel(weapon, owner), undefined, undefined, { character, costume: this.costume });
      this.scene.add(view.root);
      return view;
    } catch (error) {
      console.error(error);
      this.onError(error instanceof Error ? error.message : String(error));
      return undefined;
    }
  }

  // The two loaders below follow GameView: the same model files, the same skins.

  private characterModel(character: string): Model | undefined {
    void this.loadCharacter(character);
    const { model: name, skin } = getCharacter(character);
    return this.models.get(skin === undefined ? name : `${name}:${skin}`);
  }

  /** Starts the load of a character model once. The promise resolves when the load has ended, also after an error. */
  private loadCharacter(character: string): Promise<void> {
    const { model: name, skin } = getCharacter(character);
    const key = skin === undefined ? name : `${name}:${skin}`;
    let load = this.modelLoads.get(key);
    if (!load) {
      load = Promise.all([loadModel(name), skin === undefined ? undefined : loadCharacterSkin(skin)]).then(
        ([model, map]) => void this.models.set(key, map ? withCharacterSkin(model, map) : model),
        (error: unknown) => {
          console.error(error);
          this.onError(`The character model "${key}" did not load. Reload the page.`);
        },
      );
      this.modelLoads.set(key, load);
    }
    return load;
  }

  private weaponModel(weapon: string, character: string): WeaponModel | null | undefined {
    if (getWeapon(weapon).model === undefined) return null;
    const { key } = weaponLook(weapon, character);
    void this.loadWeapon(weapon, character);
    return this.weaponModels.get(key);
  }

  /** Starts the load of a weapon model once. The promise resolves when the load has ended, also after an error. */
  private loadWeapon(weapon: string, character: string): Promise<void> {
    if (getWeapon(weapon).model === undefined) return Promise.resolve();
    const wanted = weaponLook(weapon, character);
    const { key } = wanted;
    let load = this.weaponLoads.get(key);
    if (!load) {
      load = loadWeaponModel(weapon, wanted)
        .then((model) => void this.weaponModels.set(key, model))
        .catch((error: unknown) => {
          console.error(error);
          this.onError(`The weapon model "${key}" did not load. Reload the page.`);
        });
      this.weaponLoads.set(key, load);
    }
    return load;
  }
}
