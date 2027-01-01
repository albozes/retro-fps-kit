import { Color, DirectionalLight, Fog, Frustum, HemisphereLight, Matrix4, PerspectiveCamera, Scene, Sphere, Vector3, Vector4, WebGLRenderer } from "three";
import type { Object3D, PointLight } from "three";
import { DEFAULT_CHARACTER, getCharacter, getWeapon, hash01 } from "@kit/sim";
import type { Level, ObjectState, PlayerState, RemotePlayer, Vec3 } from "@kit/sim";
import feedback from "@game/data/view/feedback.json" with { type: "json" };
import look from "@game/data/view/look.json" with { type: "json" };
import seaData from "@game/data/view/sea.json" with { type: "json" };
import quality from "../data/quality.json" with { type: "json" };
import { loadCharacterSkin, withCharacterSkin } from "./characterSkin.ts";
import { People } from "./people.ts";
import { CharacterView } from "./characterView.ts";
import { PICTURE_MARGIN, poseDetail, poseDue } from "./poseDetail.ts";
import type { PoseDetail } from "./poseDetail.ts";
import { Effects } from "./effects.ts";
import { GroundDirt } from "./groundDirt.ts";
import { stepBreeze } from "./breeze.ts";
import { drawCaustics } from "./caustics.ts";
import { createLevelModelView, levelModelName } from "./levelModel.ts";
import { SHADOW_LAYER } from "./levelMerge.ts";
import type { ActorPlace, LevelViewState } from "./levelEffects.ts";
import type { LevelModelStatus } from "./levelModel.ts";
import { createLevelView } from "./levelView.ts";
import { retroWorkPending, setHeadset, setRetro } from "./materials.ts";
import { LevelEffects } from "./levelEffects.ts";
import { createLamps } from "./lamps.ts";
import { createLevelActors } from "./levelActors.ts";
import { LightPool } from "./lightPool.ts";
import { createMist } from "./mist.ts";
import { fallFoot, stepWater, waterPreview, waterPreviewPlace } from "./water.ts";
import { Sea } from "./sea.ts";
import { Drowning, isDrowned } from "./drowning.ts";
import { Splashes } from "./splash.ts";
import { SkyView, levelExtent } from "./sky.ts";
import "./lampReach.ts";
import "./softShadows.ts";
import type { SkyLight, SkyStatus } from "./sky.ts";
import { loadCount, loadModel, loadsInFlight, trackLoad, useGpuTextures } from "./models.ts";
import { compileScene, loadProgress, loadsEnded, nextShow, uploadTextures, warmSlowly } from "./levelWarmup.ts";
import type { LevelShow } from "./levelWarmup.ts";
import type { Model } from "./models.ts";
import { flyingLoad, loadWeaponModel, weaponLook } from "./weaponModel.ts";
import type { WeaponModel } from "./weaponModel.ts";
import { WeaponView } from "./weaponView.ts";
import { WorldItemsView } from "./worldItems.ts";
import { clientModules } from "../module.ts";
import type { ViewPart } from "../module.ts";
import { ObjectsView } from "./objectsView.ts";

export type QualityTier = keyof typeof quality.tiers;

export interface Picture {
  quality: QualityTier;
  /** Low resolution, hard pixels and vertices that jump. */
  retro: boolean;
  /** The muzzle flash style, a name in `muzzleFlashes.json`. */
  flashes: string;
}

/** Another shadow area must be this much nearer to the camera before the shadows move to it. Meters. */
const SHADOW_AREA_MARGIN = 2;
/** Meters between the border of a shadow area and the sun. */
const SUN_CLEARANCE = 30;
/** The shadow map stays as it is while the camera is farther than this from the border of the shadow area. Meters. */
const SHADOW_REST_METERS = 60;

/** Meters. All parts of the sky are nearer. */
const SKY_FAR = 1000;

/** The complete 3D picture. It reads game state and never changes it. */
export class GameView {
  readonly weapon = new WeaponView(
    (weapon, character) => this.weaponModel(weapon, character),
    (character) => this.characterModel(character),
  );
  readonly effects: Effects;
  /** The weapon items in the world (`pickups.ts` in the sim). A weapon item shows the weapon without a character skin. */
  readonly items = new WorldItemsView((weapon) => this.weaponModel(weapon, DEFAULT_CHARACTER), (message) => this.onError(message), (item) => this.first((part) => part.item?.(item)));
  /** The 3D things of the modules of the game, by module name (module.ts). */
  private readonly modules: ReadonlyMap<string, ViewPart> = new Map(
    clientModules().flatMap(({ name, view }) => (view ? [[name, view({ onError: (message) => this.onError(message) })] as const] : [])),
  );
  readonly camera = new PerspectiveCamera(look.verticalFieldOfView, 1, 0.05, 100);
  private readonly scene = new Scene();
  private readonly sun = new DirectionalLight();
  private readonly ambient = new HemisphereLight();
  private readonly bounce = new DirectionalLight();
  private readonly onError: (message: string) => void;
  private renderer: WebGLRenderer;
  private readonly fog = new Fog(look.fog, 1, 100);
  /** The sky and the tree-line rings (`sky.json`). They draw before the level. */
  private readonly sky: SkyView;
  private readonly characters = new Map<number, CharacterView>();
  /** The people of the level who speak or hold a pose (`npcs.ts` in the sim). */
  readonly people = new People((character) => this.characterModel(character));
  /** Character models by name. A name without a model is loading or failed. */
  private readonly models = new Map<string, Model | undefined>();
  /** Weapon models by weapon id. An id without a model is loading or failed. */
  private readonly weaponModels = new Map<string, WeaponModel | undefined>();
  /** Debug launch flag `skin=<id>`: shows this skin on each weapon that has it. */
  skinOverride: string | undefined;
  private level: Level | undefined;
  private levelModel: LevelModelStatus | undefined;
  private levelParts: LevelModelStatus[] = [];
  private readonly lights = new LightPool(quality.tiers[quality.default as QualityTier].levelLights, quality.levelLights.fadeMeters);
  private sea: Sea | undefined;
  private mist: Object3D | undefined;
  private drowning: Drowning | undefined;
  private splashes: Splashes | undefined;
  private levelUpdate: ((seconds: number, view: LevelViewState) => void) | undefined;
  /** The effects of the level model and of its parts: actors, water, fire. */
  private levelEffects: LevelEffects[] = [];
  private shadowAreas: { center: Vector3; radius: number }[] = [];
  private shadowArea: { center: Vector3; radius: number } | undefined;
  private readonly sunDirection = new Vector3();
  /** The 3D group of the shown level. A new level replaces it. */
  private levelGroup: Object3D | undefined;
  /** The level group stays hidden until all of it has loaded and its shaders are compiled (levelWarmup.ts). */
  private levelShow: LevelShow = "shown";
  /** The ended loads of the page at the level start. The loading bar counts only the loads after it. */
  private loadsBefore = 0;
  private picture: Picture;
  /** The mist of the water test scene (debug flag `water=`). */
  private waterPreview: LevelEffects | undefined;
  /** The draw calls and triangles of the last level picture, with the shadow pass. Tests read it. */
  private draws = { calls: 0, triangles: 0 };
  /** The doors, machines and other objects of the level (`Level.objects`). */
  private objectsView: ObjectsView | undefined;
  /** The id of an object that a camera moment closes again. */
  shut: string | undefined;
  /** The state of the objects from the session. The main loop writes it. */
  objects: readonly ObjectState[] | undefined;
  private groundDirt: GroundDirt | undefined;

  /** Adds an object of a mode to the picture (the film of multiplayer). */
  add(object: Object3D): void {
    this.scene.add(object);
  }

  /** Adds a lamp to the light pool of the shown level. Call it at once after `showLevel`, before the shaders compile. */
  addLamp(lamp: PointLight): void {
    this.lights.add(lamp);
  }

  /** The 3D group of the shown level. */
  get levelRoot(): Object3D {
    if (!this.levelGroup) throw new Error("The view shows no level.");
    return this.levelGroup;
  }

  constructor(canvas: HTMLCanvasElement, picture: Picture, onError: (message: string) => void) {
    this.picture = { ...picture };
    this.onError = onError;
    this.renderer = this.createRenderer(canvas);
    const { sun, scene } = this;
    sun.shadow.normalBias = 0.12;
    // The merged shadow-only meshes of the level (`levelMerge.ts`). The view camera does not see their layer.
    sun.shadow.camera.layers.enable(SHADOW_LAYER);
    this.sky = new SkyView(look.light.sunPosition as [number, number, number], onError);
    // The fog has the haze color of the distant forest in the sky, so far walls fade into it.
    this.fog.color = new Color(this.sky.fog);
    scene.fog = this.fog;
    // The bounce light shines straight up. Walls (normals level) and floors get none of it. It has no shadow.
    this.bounce.position.set(0, -1, 0);
    this.weapon.hands = (frame) => this.first((part) => part.hands?.(frame));
    scene.add(this.ambient, sun, sun.target, this.bounce, this.camera, this.items.root, this.people.group, ...[...this.modules.values()].flatMap(({ root }) => root ?? []));
    this.setLight(undefined, { center: [0, 0], radius: 0 });
    this.camera.rotation.order = "YXZ";
    this.camera.add(this.weapon.root);
    this.effects = new Effects(scene);
    // Debug flag `water=x,y,z`: the three water kinds side by side, without a level build.
    const waterAt = waterPreviewPlace(location.search);
    if (waterAt) {
      const preview = waterPreview(waterAt);
      this.waterPreview = new LevelEffects();
      for (const fall of preview.falls) this.waterPreview.addFall(fallFoot(fall));
      scene.add(preview.group, this.waterPreview.group);
    }
    window.addEventListener("resize", () => this.resize());
    this.applyPicture();
  }

  get canvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  /** The picture goes to a headset (vr/headset.ts). `frame` draws each picture: a headset has its own clock. */
  async enterHeadset(session: XRSession, frame: (time: number) => void, options: { readonly quality: string; readonly frameRate: number; readonly renderScale: number; readonly foveation: number; readonly warm: { readonly sliceSeconds: number } }): Promise<void> {
    // The low picture of the retro look flickers in a headset, and its vertex snap is different for each eye.
    this.setPicture({ ...this.picture, retro: false });
    this.inHeadset = true;
    this.headsetQuality = options.quality as QualityTier;
    this.warmSlice = options.warm.sliceSeconds;
    this.setPicture(this.picture);
    setHeadset(true);
    const { xr } = this.renderer;
    xr.enabled = true;
    // `placeHeadset` moves the eyes, once for the sky and the level.
    xr.cameraAutoUpdate = false;
    xr.setReferenceSpaceType("local-floor");
    xr.setFramebufferScaleFactor(options.renderScale);
    this.renderer.setAnimationLoop(frame);
    await xr.setSession(session);
    xr.setFoveation(options.foveation);
    // The slowest rate that is enough: a chip that misses a high one jumps between two rates.
    const rate = [...(session.supportedFrameRates ?? [])].filter((each) => each >= options.frameRate).sort((a, b) => a - b)[0];
    if (rate !== undefined) await session.updateTargetFrameRate(rate).catch((error: unknown) => console.warn("The headset kept its frame rate.", error));
  }

  leaveHeadset(): void {
    this.inHeadset = false;
    setHeadset(false);
    this.renderer.setAnimationLoop(null);
    this.renderer.xr.enabled = false;
    this.camera.scale.set(1, 1, 1);
    this.camera.zoom = 1;
    this.camera.fov = look.verticalFieldOfView;
    this.applyPicture();
  }
  private inHeadset = false;
  private headsetQuality: QualityTier = "low";
  private warmSlice = 0;
  /** Things that only the headset shows, for example its HUD. A picture for the page has none of them. */
  headsetOnly: Object3D | undefined;

  /** The hands of the player in a headset. A photo for a page shows none. */
  headsetHands: Object3D | undefined;

  /** The player wears a headset now. */
  get worn(): boolean {
    return this.inHeadset;
  }

  /** The last picture as a copy. The canvas of the page is empty in a headset, so this draws it there once. */
  copyPicture(): HTMLCanvasElement {
    if (this.inHeadset) this.renderFlat();
    const { canvas } = this;
    const copy = document.createElement("canvas");
    [copy.width, copy.height] = [canvas.width, canvas.height];
    copy.getContext("2d")!.drawImage(canvas, 0, 0);
    return copy;
  }

  /** Draws the view of the camera on the canvas of the page, not in the headset. */
  private renderFlat(): void {
    const { renderer, camera, headsetOnly } = this;
    const target = renderer.getRenderTarget();
    const shown = headsetOnly?.visible;
    if (headsetOnly) headsetOnly.visible = false;
    renderer.xr.enabled = false;
    const viewport = renderer.getViewport(new Vector4());
    renderer.setViewport(0, 0, this.canvas.width, this.canvas.height);
    renderer.setRenderTarget(null);
    camera.zoom = 1;
    camera.fov = look.verticalFieldOfView;
    camera.aspect = this.canvas.width / this.canvas.height;
    camera.updateProjectionMatrix();
    this.render();
    renderer.setViewport(viewport);
    renderer.setRenderTarget(target);
    renderer.xr.enabled = true;
    if (headsetOnly) headsetOnly.visible = shown!;
  }

  /** The model of a character for the hands in a headset. Undefined while it loads. */
  handModel(character: string): Model | undefined {
    return this.characterModel(character);
  }

  headsetFrame(): XRFrame | undefined {
    return this.renderer.xr.getFrame() ?? undefined;
  }

  /** Puts the two eyes at `eyes`, and the camera of the game between them. The rest of the game reads the place from the camera. */
  placeHeadset(eyes: PerspectiveCamera): void {
    eyes.far = this.camera.far;
    this.renderer.xr.updateCamera(eyes);
    eyes.matrixWorld.decompose(this.camera.position, this.camera.quaternion, this.camera.scale);
    this.camera.projectionMatrix.copy(eyes.projectionMatrix);
    this.camera.projectionMatrixInverse.copy(eyes.projectionMatrixInverse);
  }

  setPicture(wanted: Picture): void {
    // A headset draws each picture two times, 72 times a second. It has its own quality (vr.json).
    const picture = this.inHeadset ? { ...wanted, retro: false, quality: this.headsetQuality } : wanted;
    const smoothingChanged = picture.retro !== this.picture.retro;
    this.picture = { ...picture };
    if (smoothingChanged) {
      // A canvas cannot change its edge smoothing. A new canvas replaces it.
      const old = this.renderer;
      const canvas = old.domElement.cloneNode() as HTMLCanvasElement;
      old.domElement.replaceWith(canvas);
      old.dispose();
      old.forceContextLoss();
      this.renderer = this.createRenderer(canvas);
      this.shadowsDrawn = false;
    }
    this.applyPicture();
  }

  private createRenderer(canvas: HTMLCanvasElement): WebGLRenderer {
    const renderer = new WebGLRenderer({ canvas, antialias: !this.picture.retro });
    renderer.setPixelRatio(1);
    renderer.shadowMap.enabled = true;
    useGpuTextures(renderer);
    return renderer;
  }

  private applyPicture(): void {
    const { drawDistance, maxParticles, shadowMapSize, levelLights } = quality.tiers[this.picture.quality];
    this.lights.resize(levelLights);
    this.setFogRange();
    this.camera.far = this.viewDistance(drawDistance) + 1;
    this.effects.maxParticles = maxParticles;
    this.effects.flashes.style = this.picture.flashes;
    this.sun.castShadow = shadowMapSize > 0;
    if (shadowMapSize > 0 && this.sun.shadow.mapSize.x !== shadowMapSize) {
      this.sun.shadow.mapSize.set(shadowMapSize, shadowMapSize);
      // The next picture creates a shadow map with the new size.
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    this.canvas.style.imageRendering = this.picture.retro ? "pixelated" : "auto";
    this.resize();
  }

  /** A module can see farther than the draw distance of the tier, for example over open land. */
  private viewDistance(drawDistance: number): number {
    return this.first((part) => part.viewDistance?.(this.picture.quality)) ?? drawDistance;
  }

  /** The 3D things of a module. The module gives them their type. */
  part(name: string): ViewPart {
    const part = this.modules.get(name);
    if (!part) throw new Error(`The game has no client module "${name}" with a view.`);
    return part;
  }

  /** The first answer of a module. */
  private first<T>(ask: (part: ViewPart) => T | undefined): T | undefined {
    for (const part of this.modules.values()) {
      const answer = ask(part);
      if (answer !== undefined) return answer;
    }
    return undefined;
  }

  /** The root of the picture. Each group of the view hangs in it. */
  get root(): Object3D {
    return this.scene;
  }

  /** Shows or hides the people and the animals that stand in the level and do not fight. */
  set livingShown(shown: boolean) {
    this.people.group.visible = shown;
    for (const { root, living } of this.modules.values()) if (root && living) root.visible = shown;
  }

  /** The sky of a level can have nearer fog (`fogRange` in sky.json). */
  private setFogRange(): void {
    const { drawDistance } = quality.tiers[this.picture.quality];
    const [start, end] = this.sky.fogRange ?? [look.fogStartPart, 1];
    this.fog.near = drawDistance * start;
    this.fog.far = drawDistance * end;
  }

  /** The share of the full picture height (sharpness.ts). Retro mode has its own fixed height. */
  set sharpness(share: number) {
    if (share === this.sharpnessShare) return;
    this.sharpnessShare = share;
    if (!this.picture.retro) this.resize();
  }
  private sharpnessShare = 1;

  private resize(): void {
    // The headset decides the size of its picture.
    if (this.inHeadset) return;
    const { retro, quality: tier } = this.picture;
    const aspect = window.innerWidth / Math.max(1, window.innerHeight);
    const pixelRatio = Math.min(window.devicePixelRatio, quality.maxPixelRatio);
    const height = retro
      ? quality.retro.renderHeight
      : Math.max(1, Math.round(window.innerHeight * pixelRatio * quality.tiers[tier].renderScale * this.sharpnessShare));
    // CSS scales the picture to the window. The limit keeps the cost low on very wide windows.
    const width = Math.max(1, Math.round(height * Math.min(aspect, look.maxAspect)));
    this.renderer.setSize(width, height, false);
    setRetro(retro, width, height);
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  /** Sets the light of the level: the light of its sky, or the light of `look.json`. */
  private setLight(own: SkyLight | undefined, extent: { center: [number, number]; radius: number }): void {
    const light: SkyLight = own ?? { ...look.light, sunColor: "#ffffff", sunPosition: look.light.sunPosition as [number, number, number], shadowCenter: [extent.center[0], 0, extent.center[1]], shadowRadius: Math.max(look.light.shadowRadius, extent.radius) };
    const { sun, ambient, bounce } = this;
    ambient.color.set(light.sky);
    ambient.groundColor.set(light.ground);
    ambient.intensity = light.ambient;
    bounce.color.set(light.bounce.color);
    bounce.intensity = light.bounce.intensity;
    sun.color.set(light.sunColor);
    sun.intensity = light.sun;
    this.shadowAreas = [{ center: light.shadowCenter, radius: light.shadowRadius }, ...(light.shadowAreas ?? [])].map(({ center, radius }) => ({ center: new Vector3(...center), radius }));
    this.sunDirection.set(...light.sunPosition).normalize();
    this.shadowArea = undefined;
    this.placeShadows();
  }

  /** Gives the shadows to the area that is nearest to the camera. It changes only when another area is clearly nearer. */
  private placeShadows(): void {
    this.placeShadowArea();
    // The shadows of a ride level cover only its viaduct. Far from it, nobody sees them move, so the last map stays.
    const { shadowMap } = this.renderer;
    const area = this.shadowArea!;
    const rest = area.center.distanceTo(this.camera.position) > area.radius + SHADOW_REST_METERS;
    // A new map, and the first map of a level, need one picture. The level shows only after its warm-up.
    if (!rest || !this.levelShown || this.sun.shadow.map === null) this.shadowsDrawn = false;
    shadowMap.autoUpdate = !(rest && this.shadowsDrawn);
    this.shadowsDrawn = rest && this.levelShown;
  }

  /** True when the resting shadow map holds the shown level. */
  private shadowsDrawn = false;

  private placeShadowArea(): void {
    const away = (area: { center: Vector3 }) => area.center.distanceTo(this.camera.position);
    const nearest = this.shadowAreas.reduce((best, area) => (away(area) < away(best) ? area : best));
    if (nearest === this.shadowArea || (this.shadowArea && away(this.shadowArea) < away(nearest) + SHADOW_AREA_MARGIN)) return;
    this.shadowArea = nearest;
    const { sun } = this;
    const { center, radius } = nearest;
    sun.target.position.copy(center);
    // The sun stands outside the area, so a tall wall at the border also gives a shadow.
    const distance = radius + SUN_CLEARANCE;
    sun.position.copy(center).addScaledVector(this.sunDirection, distance);
    Object.assign(sun.shadow.camera, { left: -radius, right: radius, top: radius, bottom: -radius, near: 1, far: 2 * distance });
    sun.shadow.camera.updateProjectionMatrix();
    // The blur radius is in texels of the shadow map. The data value is in meters, so each quality tier has the same soft edge.
    sun.shadow.radius = (look.light.shadowEdgeMeters * sun.shadow.mapSize.x) / (2 * radius);
  }

  /** Shows the model of a level that was built in Blender. A level without a model shows its collision boxes. */
  showLevel(level: Level): void {
    if (this.level === level) return;
    this.level = level;
    // A session can join another level (the next chapter). The old level goes first.
    if (this.levelGroup) this.scene.remove(this.levelGroup);
    // Loads that are in flight now count as loads of this level.
    this.loadsBefore = loadCount().ended;
    this.levelModel = undefined;
    this.levelUpdate = undefined;
    this.levelEffects = [];
    const ownSky = this.first((part) => part.sky?.(level));
    this.sky.setLevel(ownSky ? { boxes: level.boxes, sky: ownSky } : level);
    this.fog.color.set(this.sky.fog);
    this.setFogRange();
    this.setLight(this.sky.light, levelExtent(level));
    this.levelParts = [];
    this.lights.clear();
    const model = levelModelName(level.id);
    const levelParts = new Map<string, { group: Object3D; ready: boolean }>();
    const greyBoxes = this.first((part) => part.greyBoxes?.(level));
    const characterOf = (place: ActorPlace) => this.actorCharacter(level, place.action, place.position.toArray(), place.character);
    if (model) {
      const { group, status, update, effects } = createLevelModelView(model, this.onError, this.lights, true, characterOf);
      this.levelEffects = [effects];
      this.levelModel = status;
      this.levelUpdate = update;
      this.levelGroup = group;
    } else {
      // The sim keeps all boxes.
      const grey = createLevelView(greyBoxes ? { ...level, boxes: greyBoxes } : level, this.onError, greyBoxes === undefined);
      // Finished areas of a grey level: their models stand in the place of the grey boxes.
      // Dust in the air belongs to halls. Over open water at night it looks like snow.
      const dust = level.deepWater === undefined;
      const parts = (level.parts ?? []).map((part, index) => createLevelModelView(part, this.onError, this.lights, dust && index === 0, characterOf));
      for (const { group } of parts) grey.add(group);
      this.levelParts = parts.map(({ status }) => status);
      this.levelEffects = parts.map(({ effects }) => effects);
      parts.forEach(({ group, status }, index) => levelParts.set(level.parts![index]!, { group, get ready() { return status.state === "ready"; } }));
      this.levelUpdate = (seconds, view) => parts.forEach((part) => part.update(seconds, view));
      const actors = createLevelActors(level, characterOf, this.onError);
      if (actors) {
        grey.add(actors.group);
        this.levelEffects.push(actors);
        const updateParts = this.levelUpdate;
        this.levelUpdate = (seconds, view) => {
          updateParts(seconds, view);
          actors.update(seconds, view);
        };
      }
      this.levelGroup = grey;
    }
    this.addGreyParts(level, this.levelGroup);
    this.objectsView?.dispose();
    this.objectsView = level.objects?.length ? new ObjectsView(level, this.onError) : undefined;
    if (this.objectsView) this.levelGroup.add(this.objectsView.group);
    this.groundDirt?.dispose();
    this.groundDirt = new GroundDirt(level, this.onError);
    this.levelGroup.add(this.groundDirt.group);
    for (const part of this.modules.values()) part.showLevel?.({ level, group: this.levelGroup, part: (name) => levelParts.get(name) });
    this.camera.far = this.viewDistance(quality.tiers[this.picture.quality].drawDistance) + 1;
    this.camera.updateProjectionMatrix();
    // Debug flag `warm=0`: each part shows when it has loaded, without the warm-up (comparisons of load times).
    const warm = new URLSearchParams(location.search).get("warm") !== "0";
    this.levelGroup.visible = !warm;
    this.levelShow = warm ? "loading" : "shown";
    this.scene.add(this.levelGroup, this.lights.group);
  }

  /** The share of the level load that is done, 0 to 1 (`loadProgress` in levelWarmup.ts). The loading bar shows it. */
  loadProgress(loadedShare: number): number {
    const { started, ended } = loadCount();
    const parts = this.levelModel ? [this.levelModel] : this.levelParts;
    const loads = { started: started - this.loadsBefore, ended: ended - this.loadsBefore };
    return loadProgress(this.levelShow, { parts, sky: this.sky.status }, loads, loadedShare);
  }

  /** True when the level shows. Before that, the game screen needs the loading screen. */
  get levelShown(): boolean {
    return this.levelShow === "shown";
  }

  /**
   * Shows the level when all of it has loaded, after one compile of all shaders. Call it in each frame before `render`.
   * `inGame`: the game screen shows. A browser without background compiles waits for it, so the freeze is behind the
   * loading screen and not in the front screens.
   */
  prepare(inGame: boolean): void {
    const ended = loadsEnded({
      parts: this.levelModel ? [this.levelModel] : this.levelParts,
      sky: this.sky.status,
      inFlight: loadsInFlight(),
    });
    const background = this.renderer.extensions.has("KHR_parallel_shader_compile");
    const next = nextShow(this.levelShow, ended, inGame, background);
    if (next !== "compiling" || this.levelShow === "compiling") {
      this.levelShow = next;
      return;
    }
    this.levelShow = "compiling";
    const { level, levelGroup } = this;
    // The pool lights of the level lamps are in the scene now, so the shaders get the final light count.
    const warm = () => {
      if (levelGroup) uploadTextures(this.renderer, levelGroup);
      return compileScene(this.renderer, this.scene, this.camera);
    };
    const slowly = this.inHeadset && levelGroup;
    void (slowly ? warmSlowly(this.renderer, this.scene, this.camera, levelGroup, this.warmSlice, () => this.level === level) : warm()).then(() => {
      if (this.level !== level || !levelGroup) return;
      levelGroup.visible = true;
      this.levelShow = "shown";
    });
  }

  /** The shown level. `model` is missing for a level that shows its collision boxes. `parts`: its finished areas. Tests read it. */
  shownLevel(): { id: string; show: LevelShow; model?: LevelModelStatus; parts: LevelModelStatus[]; lamps: number; sky: SkyStatus; draws: { calls: number; triangles: number }; retroWork: number } | undefined {
    // A loaded part is "ready" only when the level shows, so a test that waits for "ready" sees the whole level.
    const copy = (part: LevelModelStatus): LevelModelStatus => ({ ...part, state: part.state === "ready" && !this.levelShown ? "loading" : part.state });
    return this.level && { id: this.level.id, show: this.levelShow, model: this.levelModel && copy(this.levelModel), parts: this.levelParts.map(copy), lamps: this.lights.wanted, sky: this.sky.status, draws: { ...this.draws }, retroWork: retroWorkPending(), ...Object.assign({}, ...[...this.modules.values()].map((part) => structuredClone(part.status?.()))) };
  }

  /** The character that each figure shows, by player id. Tests read it. */
  characterFigures(): Record<number, string | undefined> {
    return Object.fromEntries([...this.characters].map(([id, view]) => [id, view.character]));
  }

  /** The base clip of each character, by player id. Tests read it. */
  characterClips(): Record<number, string | undefined> {
    return Object.fromEntries([...this.characters].map(([id, view]) => [id, view.clip]));
  }

  /** The position of one bone of each character, by player id. Tests read it. */
  characterBones(name: string): Record<number, [number, number, number]> {
    return Object.fromEntries([...this.characters].map(([id, view]) => [id, view.bonePosition(name)]));
  }

  /** The leg turn of each character, in radians. */
  characterLegYaws(): Record<number, number> {
    return Object.fromEntries([...this.characters].map(([id, view]) => [id, view.legYaw]));
  }

  /** The distance from each left hand to its weapon grip, in meters, or null for a one-hand weapon. */
  characterGripErrors(): Record<number, number | null> {
    return Object.fromEntries([...this.characters].map(([id, view]) => [id, view.gripError()]));
  }

  /** The weapon id of the model that shows: in first person, and for each character by player id. Tests read it. */
  shownWeapons(): { own: string | undefined; others: Record<number, string | undefined> } {
    return { own: this.weapon.weapon, others: Object.fromEntries([...this.characters].map(([id, view]) => [id, view.weapon])) };
  }

  character(id: number): CharacterView | undefined {
    return this.characters.get(id);
  }

  placeCamera(eye: Vector3, yaw: number, pitch: number, kick: number, alive: boolean): void {
    if (this.drowning?.active) return this.drowning.placeCamera(this.camera, yaw);
    this.camera.position.copy(eye);
    if (!alive) this.camera.position.y = this.overWater(eye.y, eye.y - feedback.deathViewDrop);
    this.camera.rotation.set(pitch + kick * feedback.viewKickRadians, yaw, alive ? 0 : 0.35);
    if (alive) for (const part of this.modules.values()) part.feel?.(this.camera);
  }

  /** A player who was shot over deep water falls onto it with the view, not through it. From below, the water does not show. */
  private overWater(from: number, to: number): number {
    const surface = this.level?.deepWater;
    return surface === undefined || from < surface ? to : Math.max(to, Math.min(from, surface + seaData.under.downOverMeters));
  }

  /**
   * The own player went down in the deep water, or not (any more). Call it on each picture, before `placeCamera`.
   * `own`: undefined while another camera shows the level. `seconds`: 0 while the match stands still.
   */
  drown(own: PlayerState | undefined, eye: Vec3, pitch: number, seconds: number): boolean {
    const down = own && this.level && isDrowned(this.level, own) ? own : undefined;
    this.drowning?.update(down, eye, pitch, seconds, !this.inHeadset, this.effects.maxParticles);
    return this.drowning?.active === true;
  }

  /** The splashes of bodies that fall into the deep water. Gives the places of the new ones. `seconds`: 0 while the match stands still. */
  splash(bodies: readonly { id: number; x: number; y: number; z: number }[], seconds: number): readonly { id: number; x: number; y: number; z: number }[] {
    return this.splashes?.update(bodies, seconds, this.effects.maxParticles, this.inHeadset ? this.camera.position : undefined) ?? [];
  }

  /** The key of a character model in `models`: the model name, with `:<skin>` for a face and skin variant. */
  private characterKey(character: string): string {
    const { model, skin } = getCharacter(character);
    return skin === undefined ? model : `${model}:${skin}`;
  }

  /**
   * Gives the model of a character, or `undefined` while it loads. A model that does not load shows an error.
   * A character with a `skin` gets a copy of the model with that texture. The geometry stays shared.
   */
  private characterModel(character: string): Model | undefined {
    const { model: name, skin } = getCharacter(character);
    const key = this.characterKey(character);
    if (!this.models.has(key)) {
      this.models.set(key, undefined);
      trackLoad(Promise.all([loadModel(name), skin === undefined ? undefined : loadCharacterSkin(skin)])).then(
        ([model, map]) => this.models.set(key, map ? withCharacterSkin(model, map) : model),
        (error: unknown) => {
          console.error(error);
          this.onError(`The character model "${key}" did not load. Reload the page.`);
        },
      );
    }
    return this.models.get(key);
  }

  /**
   * Gives the model of a weapon for a character: `null` for a weapon without a model, `undefined` while it loads.
   * The weapon gets the skin of the character (or of `skinOverride`) when the weapon has that skin.
   * A model that does not load shows an error.
   */
  private weaponModel(weapon: string, character: string): WeaponModel | null | undefined {
    if (getWeapon(weapon).model === undefined) return null;
    const wanted = weaponLook(weapon, character, this.skinOverride);
    const { key } = wanted;
    if (!this.weaponModels.has(key)) {
      this.weaponModels.set(key, undefined);
      trackLoad(loadWeaponModel(weapon, wanted))
        .then((model) => this.weaponModels.set(key, model))
        .catch((error: unknown) => {
          console.error(error);
          this.onError(`The weapon model "${key}" did not load. Reload the page.`);
        });
    }
    return this.weaponModels.get(key);
  }

  /** The shot of a player: a harpoon or a rocket flies, all other weapons show a tracer. `muzzle`: of the gun that shows. */
  showShot(player: number, weapon: string, character: string, muzzle: Object3D, end: Vector3): void {
    const model = this.weaponModel(weapon, character);
    if (this.effects.flying.fire(player, weapon, model ? flyingLoad(model) : undefined, muzzle, end)) return;
    this.effects.tracer(muzzle.getWorldPosition(new Vector3()), end);
  }

  private createCharacter(player: RemotePlayer): CharacterView | undefined {
    const model = this.characterModel(player.character);
    if (!model) return undefined;
    try {
      // Villains get a slight random tint on their clothes, so a group of guards does not look the same.
      // A rank variant keeps its exact colors, so the player knows it at once.
      const tints = look.clothTint.colors;
      const character = getCharacter(player.character);
      const costume = player.costume ?? 0;
      const tint = costume === 0 && character.faction === "villain" && character.spawnEvery === undefined ? tints[Math.floor(hash01(player.id, 31) * tints.length)] : undefined;
      const view = new CharacterView(model, (weapon, character) => this.weaponModel(weapon, character), player.id, tint, { character: player.character, costume }, (act) => this.first((part) => part.leave?.(act)));
      view.carries = (one) => this.first((part) => part.carries?.(one));
      view.character = player.character;
      view.costume = costume;
      this.characters.set(player.id, view);
      this.scene.add(view.root);
      return view;
    } catch (error) {
      // Do not try again in each frame. The error stays on the screen.
      console.error(error);
      this.models.set(this.characterKey(player.character), undefined);
      this.onError(error instanceof Error ? error.message : String(error));
      return undefined;
    }
  }

  /** A film gives each character a pose in each frame (cinema/player.ts). The game saves the poses that nobody sees. */
  everyPose = false;
  private poseFrame = 0;
  private readonly pictureFrustum = new Frustum();
  private readonly pictureMatrix = new Matrix4();
  private readonly pictureBall = new Sphere(new Vector3(), PICTURE_MARGIN);

  /** The pose detail of a character for the camera of this frame. Before the level shows, all characters are in the scene: their shaders compile with it. */
  private detailOf(player: RemotePlayer): PoseDetail {
    if (this.everyPose || !player.bot || !this.levelShown) return 1;
    const { center } = this.pictureBall;
    center.set(player.x, player.y + 1, player.z);
    return poseDetail(center.distanceTo(this.camera.position), this.pictureFrustum.intersectsSphere(this.pictureBall));
  }

  /** Call it after the camera has its place. */
  updateCharacters(players: readonly RemotePlayer[], seconds: number): void {
    this.poseFrame += 1;
    this.camera.updateMatrixWorld();
    this.pictureFrustum.setFromProjectionMatrix(this.pictureMatrix.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse));
    const hidden = new Set<CharacterView>();
    for (const player of players) {
      let known = this.characters.get(player.id);
      // Each match counts its ids from the same numbers. The guard of another mission must not keep the old figure
      //.
      if (known && (known.character !== player.character || known.costume !== (player.costume ?? 0))) {
        known.dispose();
        this.characters.delete(player.id);
        known = undefined;
      }
      const view = known ?? this.createCharacter(player);
      if (!view) continue;
      const detail = this.detailOf(player);
      if (detail === "hidden") {
        view.move(player, seconds);
        view.root.removeFromParent();
        hidden.add(view);
        continue;
      }
      // A character that comes back into the picture gets its pose at once.
      const back = !known || view.root.parent === null;
      if (back) this.scene.add(view.root);
      if (back || poseDue(detail, this.poseFrame, player.id)) view.update(player, seconds);
      else view.move(player, seconds);
    }
    for (const [id, view] of this.characters) {
      if (players.some((player) => player.id === id)) continue;
      view.dispose();
      this.characters.delete(id);
    }
  }

  /** The deep water with its mist, and the lanterns of a grey level. */
  private addGreyParts(level: Level, group: Object3D): void {
    const lamps = level.lamps ?? [];
    this.sea = this.mist = this.drowning = this.splashes = undefined;
    if (level.deepWater !== undefined) {
      const { center, radius } = levelExtent(level);
      this.sea = new Sea(level.deepWater, center, radius, lamps.map(({ position, color, power }) => ({ position, color, power })));
      this.sea.setMoon(this.sky.moonDirection);
      group.add(this.sea.mesh);
      const mist = createMist(level);
      if (mist) group.add(mist);
      this.mist = mist;
      this.drowning = new Drowning(level, this.sea);
      this.splashes = new Splashes(level);
      group.add(this.drowning.group, this.splashes.group);
    }
    if (lamps.length > 0) {
      const { group: lanterns, lights } = createLamps(lamps);
      group.add(lanterns);
      for (const light of lights) this.lights.add(light);
    }
  }

  /** Moves the effects and actors of the level. */
  updateLevel(seconds: number): void {
    this.placeShadows();
    stepWater(seconds);
    this.sea?.setShore(this.sky.mirroredRing);
    stepBreeze(seconds);
    if (this.levelModel?.caustics || this.levelParts.some((part) => part.caustics)) drawCaustics(this.renderer, seconds);
    this.waterPreview?.update(seconds);
    this.levelUpdate?.(seconds, { camera: this.camera.position, maxParticles: quality.tiers[this.picture.quality].maxParticles });
    this.objectsView?.update(seconds, this.objects, this.shut);
    const { camera, fog, objects, ambient, bounce, sun } = this;
    for (const part of this.modules.values()) part.update?.({ seconds, camera, quality: this.picture.quality, fog, light: { ambient, bounce, sun, pool: this.lights }, objects });
  }

  /** The character of an actor of the level. A module can give another one than the model names. */
  private actorCharacter(level: Level, action: string, position: Vec3, character: string): string {
    return this.first((part) => part.actorCharacter?.(level, action, position, character)) ?? character;
  }

  /** The level actors react to the player at `target` (`caught` in levelEffects.json), for example to a camera flash. */
  catchActors(target: Vector3): void {
    for (const effects of this.levelEffects) effects.catchActors(target);
    for (const part of this.modules.values()) part.react?.(target);
  }

  /** The places of the water falls of the level model (sound). */
  waterFalls(): Vector3[] {
    return this.levelEffects.flatMap((effects) => effects.fallPlaces);
  }

  /** The places of the big waterfalls of the modules (sound). */
  bigFalls(): Vector3[] {
    return [...this.modules.values()].flatMap((part) => part.waterfalls?.() ?? []);
  }

  /** The number of level actors that react to the photo (tests). */
  get caughtActors(): number {
    return this.levelEffects.reduce((sum, effects) => sum + effects.caughtCount, 0);
  }

  /**
   * Takes the photo of the view: one frame without the first-person weapon, cut to `aspect` from the middle, `zoom` times larger.
   * The HUD is not in the canvas.
   */
  photo(aspect: number, zoom = 1): HTMLCanvasElement {
    const shown = this.weapon.root.visible;
    this.weapon.root.visible = false;
    if (this.headsetHands) this.headsetHands.visible = false;
    if (this.inHeadset) this.renderFlat();
    else this.render();
    if (this.headsetHands) this.headsetHands.visible = true;
    const source = this.renderer.domElement;
    const width = Math.round(Math.min(source.width, source.height * aspect) / zoom);
    const height = Math.round(width / aspect);
    const photo = document.createElement("canvas");
    photo.width = width;
    photo.height = height;
    photo.getContext("2d")!.drawImage(source, (source.width - width) / 2, (source.height - height) / 2, width, height, 0, 0, width, height);
    this.weapon.root.visible = shown;
    return photo;
  }

  /** The sky is farther than the level. The eyes of a headset have one far plane, so it moves only for the sky. */
  private renderFarSky(): void {
    const eyes = this.renderer.xr.getCamera();
    const all = [eyes, ...eyes.cameras];
    const saved = all.map(({ projectionMatrix }) => projectionMatrix.clone());
    const { near } = this.camera;
    for (const { projectionMatrix: { elements } } of all) {
      elements[10] = -(SKY_FAR + near) / (SKY_FAR - near);
      elements[14] = (-2 * SKY_FAR * near) / (SKY_FAR - near);
    }
    this.sky.render(this.renderer, this.camera);
    all.forEach(({ projectionMatrix }, index) => projectionMatrix.copy(saved[index]!));
  }

  /** The color of the far air. */
  get haze(): Color {
    return this.fog.color;
  }

  /** Draws a screen of the headset (vr/menuPanel.ts) over the picture of the level, or under the sky. */
  renderMenu(scene: Scene, overLevel: boolean): void {
    const { renderer } = this;
    renderer.autoClear = false;
    if (!overLevel) {
      renderer.clear();
      this.renderFarSky();
    }
    renderer.clearDepth();
    renderer.render(scene, this.camera);
  }

  render(): void {
    const { renderer } = this;
    renderer.autoClear = false;
    this.lights.update(this.camera);
    const under = this.drowning?.submerged === true;
    if (this.mist) this.mist.visible = !under;
    if (under) this.drowning!.render(renderer, this.fog, () => renderer.render(this.scene, this.camera));
    else {
      renderer.clear();
      if (renderer.xr.enabled) this.renderFarSky();
      else this.sky.render(renderer, this.camera);
      renderer.clearDepth();
      renderer.render(this.scene, this.camera);
    }
    // `info.render` starts again at each render call. This one holds the level and its shadow pass, not the sky.
    this.draws = { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles };
  }
}
