import { models } from "@game/data/files.ts";
import { Mesh } from "three";
import type { AnimationClip, Group, Material, MeshLambertMaterial, MeshStandardMaterial, WebGLRenderer } from "three";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import { copyMaterial, useModelTexture } from "./materials.ts";
import { sharePicture } from "./sharedPictures.ts";


export interface Model {
  readonly scene: Group;
  readonly animations: readonly AnimationClip[];
}

// The build compresses the geometry of each model (tools/build/glbGeometry.ts). A model from Blender is plain.
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const cache = new Map<string, Promise<Model>>();

/**
 * The build ships the level textures as GPU texture files (KTX2, tools/build/assets.json). The Basis transcoder of
 * three (folder `basis/` of the build) turns them into a format of the graphics chip. The renderer says which.
 */
let ktx2: KTX2Loader | undefined;
export function useGpuTextures(renderer: WebGLRenderer): void {
  ktx2 ??= new KTX2Loader().setTranscoderPath(new URL("./basis/", document.baseURI).href);
  ktx2.detectSupport(renderer);
  loader.setKTX2Loader(ktx2);
}
let inFlight = 0;
let started = 0;

/** Counts a load until it ends. The level shows only when no load is in flight (GameView.prepare). */
export function trackLoad<T>(load: Promise<T>): Promise<T> {
  inFlight += 1;
  started += 1;
  return load.finally(() => (inFlight -= 1));
}

/** All model and texture loads since the page start, and the loads of them that have ended. The loading bar reads them. */
export function loadCount(): { started: number; ended: number } {
  return { started, ended: started - inFlight };
}

/** The number of model and texture loads that have not ended. */
export function loadsInFlight(): number {
  return inFlight;
}

/** Replaces the glTF materials with game materials, so all models get the same light and retro mode. */
function toGameMaterial(source: Material): MeshLambertMaterial {
  const standard = source as MeshStandardMaterial;
  for (const texture of [standard.map, standard.normalMap, standard.emissiveMap]) {
    if (!texture) continue;
    useModelTexture(texture);
    // After the filters: an update of a shared picture sends it to the graphics chip again.
    sharePicture(texture);
  }
  const material = copyMaterial(standard as unknown as MeshLambertMaterial);
  source.dispose();
  return material;
}

function prepare(scene: Group): void {
  scene.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    object.material = Array.isArray(object.material) ? object.material.map(toGameMaterial) : toGameMaterial(object.material);
    object.castShadow = true;
    object.receiveShadow = true;
  });
}

/** Gives the names of all model files, for example `characters/figure`. */
export function modelNames(): string[] {
  return Object.keys(models).map((path) => path.replace(/\.glb$/, ""));
}

/**
 * Removes a model from the load cache. The next `loadModel` of the name loads the file again. The caller disposes the
 * geometries and textures of the old model (the terrain view releases a stage behind the train, terrainView.ts).
 */
export function forgetModel(name: string): void {
  cache.delete(name);
}

/** Loads a model once. The name is the path below `game/assets/models` without `.glb`. */
export function loadModel(name: string): Promise<Model> {
  let model = cache.get(name);
  if (!model) {
    const url = models[`${name}.glb`];
    model = url
      ? trackLoad(
          loader.loadAsync(url).then((gltf) => {
            prepare(gltf.scene);
            return { scene: gltf.scene, animations: gltf.animations };
          }),
        )
      : Promise.reject(new Error(`The model file "${name}.glb" does not exist.`));
    cache.set(name, model);
  }
  return model;
}
