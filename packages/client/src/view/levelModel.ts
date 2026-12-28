import { AddEquation, AdditiveBlending, Color, CustomBlending, Group, Mesh, MeshBasicMaterial, MeshLambertMaterial, OneFactor, PointLight, Vector3 } from "three";
import type { Material, Object3D } from "three";
import { getCharacter } from "@kit/sim";
import look from "@game/data/view/look.json" with { type: "json" };
import { loadCharacterSkin, withCharacterSkin } from "./characterSkin.ts";
import { actorHeld, actorPlace, LevelEffects, LevelError, makeFlowing } from "./levelEffects.ts";
import type { LightPool } from "./lightPool.ts";
import { LampGlass } from "./lampGlass.ts";
import type { ActorPlace, LevelViewState } from "./levelEffects.ts";
import { mergeLevel } from "./levelMerge.ts";
import { levelObjectRole } from "./levelRoles.ts";
export { levelObjectRole };
export type { LevelObjectRole } from "./levelRoles.ts";
import { fixRetroGeometry } from "./retroGeometry.ts";
import { CLOSE_SEAMS, inScene } from "./tJunctions.ts";
import { loadModel, modelNames } from "./models.ts";
import { receiveBreeze } from "./breeze.ts";
import { addVertexSnap, fillSeamsInRetro, liftInRetro, whenRetro } from "./materials.ts";
import { causticProjector, Caustics } from "./caustics.ts";
import { varyStones } from "./stoneBlocks.ts";
import { createWaterMaterial, fallFoot, waterKind } from "./water.ts";

export interface PointLightSettings {
  readonly color: string;
  /** In three.js units (candela). */
  readonly intensity: number;
  /** Meters. The light is zero at this distance. */
  readonly range: number;
  /** 0 is a steady light, 1 is a strong flicker (`fire.light` in `levelEffects.json`). */
  readonly flicker: number;
  /** An electric lamp with a loose contact: 0 is steady, 1 goes out in a dip (`fire.bulb` in `levelEffects.json`). */
  readonly loose: number;
}

/** Reads the custom properties of a `LIGHT_` empty. A missing or bad value stops the load with the object name. */
export function pointLightSettings(name: string, extras: Record<string, unknown>): PointLightSettings {
  const number = (key: string, fallback?: number): number => {
    const value = extras[key] ?? fallback;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
      throw new Error(`The level light "${name}" needs a number "${key}" of 0 or more.`);
    }
    return value;
  };
  const color = extras.color;
  if (typeof color !== "string" || !/^#?[0-9a-fA-F]{6}$/.test(color)) {
    throw new Error(`The level light "${name}" needs a hex "color", for example "#ffaa55".`);
  }
  return {
    color: color.startsWith("#") ? color : `#${color}`,
    intensity: number("intensity"),
    range: number("range"),
    flicker: Math.min(1, number("flicker", 0)),
    loose: Math.min(1, number("loose", 0)),
  };
}

/** The file of a level that was built in Blender, or `undefined` for a grey box level. */
export function levelModelName(id: string): string | undefined {
  const name = `levels/${id}`;
  return modelNames().includes(name) ? name : undefined;
}

export interface LevelModelStatus {
  state: "loading" | "ready" | "failed";
  meshes: number;
  lights: number;
  /** Numbers of different materials: with a normal map, with alpha blend (decals), with alpha test (grass tufts). */
  normalMaps: number;
  decals: number;
  cutouts: number;
  /** Effect materials with running water. */
  flows: number;
  /** Water materials (`water_still`, `water_flow`, `water_fall`) and meshes with a fall (they get mist). */
  water: number;
  falls: number;
  /** Meshes with an `fx_` material. They draw after the decals (`EFFECT_RENDER_ORDER`). */
  effectMeshes: number;
  /** Level actors that play their clip. */
  actors: number;
  /** Fire emitters (`FX_` empties with fx = "fire") and lights that flicker. */
  fires: number;
  flickers: number;
  /** Light shafts with motes, and the motes that the last frame drew (air and shafts). */
  shafts: number;
  motes: number;
  /** Windows that throw the light of moving water (`FX_` empties with fx = "caustics"). */
  caustics: number;
  /** Materials that a fan blows or that turn (`flutter`, `spin`). */
  moving: number;
  /** Meshes of block walls with the stone rule (`stoneBlocks.ts`). */
  stones: number;
  /** The draw call merge (`levelMerge.ts`): meshes merged and kept, merged view meshes and shadow-only meshes. */
  merged: number;
  kept: number;
  viewChunks: number;
  shadowChunks: number;
  /** Corners that touched the inside of an edge, and the triangles that their split added (`tJunctions.ts`). Retro mode only. */
  seams: number;
  seamTriangles: number;
  /** Triangles that lie as a layer on a face behind them (`layers.ts`). Retro mode only. */
  layers: number;
  /** Milliseconds: the merge, the seam split and the layers on the main thread and in all, and the load until the level is ready. */
  mergeMs: number;
  seamMs: number;
  seamTotalMs: number;
  loadMs: number;
}

/** The effects of `FX_` objects (skills/make-art/object-names.md). */
const FX_KINDS = ["fire", "lightshaft", "caustics"];
/**
 * Debug launch flag `decals=paint`: each decal draws in pure magenta and keeps its alpha.
 */
const PAINT_DECALS = globalThis.location !== undefined && new URLSearchParams(globalThis.location.search).get("decals") === "paint";

/** The draw order of effect meshes: after all decals (order 0). */
export const EFFECT_RENDER_ORDER = 1;

/** Effect surfaces (light shafts, running water): no light, added to the picture, no depth write. Water gets its own look. */
function toEffectMaterial(source: Material, effects: LevelEffects, caustics: Caustics, status: LevelModelStatus): Material {
  const kind = waterKind(source.name);
  if (kind) {
    let material: Material;
    try {
      material = createWaterMaterial(kind, source.name, source.userData.flow, (source as MeshLambertMaterial).vertexColors);
    } catch (error) {
      throw new LevelError((error as Error).message);
    }
    status.water += 1;
    source.dispose();
    return material;
  }
  const group = source.userData.caustics as unknown;
  if (group !== undefined) {
    if (typeof group !== "string" || !group) throw new LevelError(`The material "${source.name}" needs a text "caustics".`);
    caustics.receive(source as MeshLambertMaterial, group);
  }
  try {
    if (receiveBreeze(source as MeshLambertMaterial)) status.moving += 1;
  } catch (error) {
    throw new LevelError((error as Error).message);
  }
  if (!source.name.startsWith("fx_")) {
    if (PAINT_DECALS && source.name.startsWith("decal_")) {
      const decal = source as MeshLambertMaterial;
      decal.color.set("#000000");
      decal.emissive.set("#ff00ff");
      decal.emissiveMap = null;
    }
    return source;
  }
  const { map, color, side } = source as MeshLambertMaterial;
  // Keep the side of the glTF material. A crossed card (lantern flame, glow) seen from its back drew nothing before.
  const material = new MeshBasicMaterial({ name: source.name, map, color: color ?? new Color("#ffffff"), side, transparent: true, blending: AdditiveBlending, depthWrite: false });
  // Retro mode moves the vertices of the surface below a running-water strip. The strip moves with them.
  material.onBeforeCompile = (shader) => addVertexSnap(shader);
  material.customProgramCacheKey = () => "vertexSnap";
  const flow = source.userData.flow as unknown;
  if (flow !== undefined) {
    if (typeof flow !== "number" || !Number.isFinite(flow)) throw new LevelError(`The effect material "${source.name}" needs a number "flow".`);
    effects.addFlow(makeFlowing(material, flow));
    status.flows += 1;
  } else {
    // The glTF export puts the gray of an effect card into its alpha too. Alpha-weighted adding then
    // squares the gray, and a light shaft shrinks to a thin core. A card without `flow` adds its color as it is.
    Object.assign(material, { blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneFactor });
  }
  source.dispose();
  return material;
}

/**
 * A pane that shows the sky, also when a part of the level stands behind it. The sky is in the picture already. The pane
 * draws first and writes only its depth, so nothing behind it can draw over the sky.
 */
function makeSkyPane(pane: Mesh): void {
  for (const source of [pane.material].flat()) source.dispose();
  const material = new MeshBasicMaterial({ name: "sky", colorWrite: false });
  material.onBeforeCompile = (shader) => addVertexSnap(shader);
  material.customProgramCacheKey = () => "vertexSnap";
  pane.material = material;
  pane.renderOrder = -1;
}

/** Prepares the level scene. Returns the level actors, read from their empties before the game removes them. */
function prepareLevel(scene: Object3D, status: LevelModelStatus, effects: LevelEffects, air: boolean, lights: LightPool): ActorPlace[] {
  const hidden: Object3D[] = [];
  const actors: ActorPlace[] = [];
  const caustics = new Caustics();
  const seen = new Map<Material, Material>();
  const toEffect = (material: Material) => {
    if (!seen.has(material)) seen.set(material, toEffectMaterial(material, effects, caustics, status));
    return seen.get(material)!;
  };
  const counted = new Set<Material>();
  scene.updateMatrixWorld(true);
  scene.traverse((object) => {
    const fx = object.userData.fx as unknown;
    if (fx !== undefined && (typeof fx !== "string" || !FX_KINDS.includes(fx))) {
      throw new LevelError(`The level object "${object.name}" has the effect "${String(fx)}". Use one of: ${FX_KINDS.join(", ")}.`);
    }
    if (fx === "fire") effects.fires.addFire(object.getWorldPosition(new Vector3()));
    if (object.name.startsWith("SWING_")) effects.addSwing(object);
    if (fx === "lightshaft") effects.motes.addShaft(object);
    if (fx === "caustics") {
      try {
        caustics.add(causticProjector(object.name, object.userData));
      } catch (error) {
        throw new LevelError((error as Error).message);
      }
    }
    const role = levelObjectRole(object.name);
    if (role === "hidden") {
      const actor = actorPlace(object);
      if (actor) actors.push(actor);
      return void hidden.push(object);
    }
    if (role === "light") {
      const settings = pointLightSettings(object.name, object.userData);
      const light = new PointLight(settings.color, settings.intensity, settings.range);
      object.add(light);
      lights.add(light);
      if (settings.loose > 0) effects.fires.addBulb(light, settings.loose);
      else effects.fires.addLight(light, settings.flicker);
      status.lights += 1;
      return;
    }
    if (!(object instanceof Mesh)) return;
    if (object.name.startsWith("SKY_")) return makeSkyPane(object);
    object.material = Array.isArray(object.material) ? object.material.map(toEffect) : toEffect(object.material);
    const materials: Material[] = Array.isArray(object.material) ? object.material : [object.material];
    // Decals, grass tufts and effects get no shadow of their own. Canopy leaves and vines (alpha cutouts)
    // do: they put patches of light and shade on the ground below.
    object.castShadow = materials.every(
      (material) => (!material.transparent && material.alphaTest === 0) || (material.alphaTest > 0 && material.name.includes("canopy")),
    );
    // Effects (light shafts, running water) draw after the decals. Without this, three.js sorts by the mesh
    // center, and a large merged decal strip whose center is nearer drew over a light shaft.
    if (materials.some((material) => material.name.startsWith("fx_"))) {
      object.renderOrder = EFFECT_RENDER_ORDER;
      status.effectMeshes += 1;
    }
    // Water is half clear. It draws after the decals too, so a decal on the basin floor shows through it.
    if (materials.some((material) => waterKind(material.name))) object.renderOrder = EFFECT_RENDER_ORDER;
    if (materials.some((material) => waterKind(material.name) === "fall")) {
      effects.addFall(fallFoot(object));
      status.falls += 1;
    }
    object.receiveShadow = true;
    status.meshes += 1;
    for (const material of materials) {
      if (counted.has(material)) continue;
      counted.add(material);
      if ((material as MeshLambertMaterial).normalMap) status.normalMaps += 1;
      if (material.transparent && !material.depthWrite) status.decals += 1;
      if (material.name.startsWith("decal_") || material.name.startsWith("fx_")) liftInRetro(material);
      if (material.alphaTest > 0) status.cutouts += 1;
    }
  });
  for (const object of hidden) object.removeFromParent();
  try {
    caustics.check();
  } catch (error) {
    throw new LevelError((error as Error).message);
  }
  status.caustics = caustics.count;
  if (air) effects.motes.addAir();
  status.fires = effects.fires.fireCount;
  status.flickers = effects.fires.flickerCount;
  status.shafts = effects.motes.shaftCount;
  return actors;
}

/** Loads the model of a level. The status changes when the load ends. */
export function createLevelModelView(
  name: string,
  onError: (message: string) => void,
  lights: LightPool,
  /** Dust in the air around the camera. A level of several parts needs it one time only. */
  air = true,
  /** The character of a level actor (the culprit rule of the sim). Without it, the character of the empty. */
  characterOf: (place: ActorPlace) => string = (place) => place.character,
): { group: Group; status: LevelModelStatus; effects: LevelEffects; update: (seconds: number, view?: LevelViewState) => void } {
  const group = new Group();
  const effects = new LevelEffects();
  group.add(effects.group);
  const status: LevelModelStatus = { state: "loading", meshes: 0, lights: 0, normalMaps: 0, decals: 0, cutouts: 0, flows: 0, water: 0, falls: 0, effectMeshes: 0, actors: 0, fires: 0, flickers: 0, shafts: 0, motes: 0, caustics: 0, moving: 0, stones: 0, merged: 0, kept: 0, viewChunks: 0, shadowChunks: 0, seams: 0, seamTriangles: 0, layers: 0, mergeMs: 0, seamMs: 0, seamTotalMs: 0, loadMs: 0 };
  const glass = new LampGlass(lights);
  const started = performance.now();
  loadModel(name)
    .then(async (model) => {
      const scene = model.scene.clone();
      const actors = prepareLevel(scene, status, effects, air, lights);
      // Block walls without a visible repeat. Debug flag `stones=0`: the plain textures, for picture comparisons.
      if (new URLSearchParams(location.search).get("stones") !== "0") status.stones = varyStones(scene);
      const mergeStart = performance.now();
      // Debug flag `merge=0`: the level without the merge, for picture and speed comparisons.
      if (new URLSearchParams(location.search).get("merge") !== "0") Object.assign(status, mergeLevel(scene, look.levelMerge));
      status.mergeMs = Math.round(performance.now() - mergeStart);
      // Retro mode opens gaps where a corner of one kit piece touches the edge of the next, and faces on a face behind
      // them fight with it. The fixes cost load time, so they run only in retro mode. Debug flag `seams=0` keeps both.
      if (CLOSE_SEAMS) {
        whenRetro(async () => {
          const fixed = await fixRetroGeometry(scene);
          Object.assign(status, { seams: fixed.seams, seamTriangles: fixed.seamTriangles, layers: fixed.layers, seamMs: fixed.mainMs, seamTotalMs: fixed.totalMs });
        }, () => inScene(group));
      }
      if (CLOSE_SEAMS) scene.traverse((object) => {
        if (object instanceof Mesh) for (const material of [object.material].flat()) if (material instanceof MeshLambertMaterial) fillSeamsInRetro(material);
      });
      group.add(scene);
      glass.find(scene);
      for (const found of actors) {
        const place = { ...found, character: characterOf(found) };
        const held = actorHeld(place.action);
        const { model, skin } = getCharacter(place.character);
        const [body, map] = await Promise.all([loadModel(model), skin === undefined ? undefined : loadCharacterSkin(skin)]);
        effects.addActor(place, map ? withCharacterSkin(body, map) : body, held ? await loadModel(held) : undefined);
        status.actors = effects.actorCount;
      }
      status.loadMs = Math.round(performance.now() - started);
      status.state = "ready";
    })
    .catch((error: unknown) => {
      console.error(error);
      status.state = "failed";
      onError(error instanceof LevelError ? error.message : `The level "${name}" did not load. Reload the page.`);
    });
  return {
    group,
    status,
    effects,
    update: (seconds, view) => {
      effects.update(seconds, view);
      glass.update();
      status.motes = effects.motes.count;
    },
  };
}
