import { InstancedMesh, Mesh, MeshBasicMaterial, Scene, SkinnedMesh, Texture, WebGLRenderTarget } from "three";
import type { Camera, Material, Object3D, WebGLRenderer } from "three";

/**
 * A new level waits hidden until all of it has loaded. Then the graphics card gets its textures and shaders in one step,
 * and the level shows at once. Without this step, each level part showed on its own, and each part with lamps made
 * three.js compile all materials again (the light count changed). In Firefox, each compile froze the page for up to 2 s.
 *
 * - `loading`: the parts, the sky or the models still load.
 * - `waiting`: all has loaded. The browser cannot compile in the background, so the step waits for the game screen.
 * - `compiling`: the graphics card compiles the shaders.
 * - `shown`: the level is visible.
 */
export type LevelShow = "loading" | "waiting" | "compiling" | "shown";

/** The load state that the warm-up reads. `state` comes from each level model and part (`LevelModelStatus`). */
export interface LevelLoads {
  readonly parts: readonly { readonly state: "loading" | "ready" | "failed" }[];
  readonly sky: { readonly loaded: number; readonly images: number; readonly failed: number };
  /** Model and texture loads that have not ended (`loadsInFlight` in models.ts). */
  readonly inFlight: number;
}

/** True when nothing of the level loads any more. A part or image that failed counts as ended: its error shows. */
export function loadsEnded({ parts, sky, inFlight }: LevelLoads): boolean {
  return inFlight === 0 && parts.every((part) => part.state !== "loading") && sky.loaded + sky.failed >= sky.images;
}

/**
 * The share of the level load that is done, 0 to 1, for the loading bar.
 * The loads (parts, sky images, model and texture files) fill `loadedShare` of the bar. The shader compile fills the rest
 * in one step, because the browser freezes while it compiles. `loads`: the loads since the level start (`loadCount`).
 */
export function loadProgress(show: LevelShow, { parts, sky }: Omit<LevelLoads, "inFlight">, loads: { started: number; ended: number }, loadedShare: number): number {
  if (show === "shown") return 1;
  if (show !== "loading") return loadedShare;
  const fractions = [
    parts.length === 0 ? 1 : parts.filter((part) => part.state !== "loading").length / parts.length,
    sky.images === 0 ? 1 : Math.min(1, (sky.loaded + sky.failed) / sky.images),
    loads.started === 0 ? 1 : loads.ended / loads.started,
  ];
  return (loadedShare * fractions.reduce((sum, fraction) => sum + fraction, 0)) / fractions.length;
}

/**
 * The next state of the warm-up.
 * - `inGame`: the game screen shows (the front screens are closed). The loading screen covers a long step there.
 * - `background`: the browser compiles shaders without a freeze (`KHR_parallel_shader_compile`), so the step can run
 *   while the front screens are open.
 */
export function nextShow(show: LevelShow, ended: boolean, inGame: boolean, background: boolean): LevelShow {
  if (show === "loading" && ended) return inGame || background ? "compiling" : "waiting";
  if (show === "waiting" && (inGame || background)) return "compiling";
  return show;
}

/** Sends each texture of the materials under `root` to the graphics card. Without it, the first picture does it. */
export function uploadTextures(renderer: WebGLRenderer, root: Object3D): number {
  const textures = texturesOf(root);
  for (const texture of textures) renderer.initTexture(texture);
  return textures.size;
}

function texturesOf(root: Object3D): Set<Texture> {
  const textures = new Set<Texture>();
  root.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const materials: Material[] = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      for (const value of Object.values(material)) if (value instanceof Texture) textures.add(value);
    }
  });
  return textures;
}

/**
 * The same work as `uploadTextures` and `compileScene` in small steps, for a headset: a picture that stands still there
 * makes people sick. It also sends the shapes, which else the first look at each thing does. `alive`: the level is still wanted.
 */
export async function warmSlowly(renderer: WebGLRenderer, scene: Scene, camera: Camera, root: Object3D, sliceSeconds: number, alive: () => boolean): Promise<void> {
  const meshes: Mesh[] = [];
  root.traverse((object) => object instanceof Mesh && meshes.push(object));
  const seen = new Set<string>();
  const target = new WebGLRenderTarget(4, 4);
  const plain = new MeshBasicMaterial();
  const alone = new Scene();
  alone.overrideMaterial = plain;
  alone.matrixWorldAutoUpdate = false;
  const steps: Iterable<() => void>[] = [
    [...texturesOf(root)].map((texture) => () => renderer.initTexture(texture)),
    meshes.map((mesh) => () => {
      const key = [[mesh.material].flat().map(({ uuid }) => uuid), Object.keys(mesh.geometry.attributes), mesh instanceof SkinnedMesh, mesh instanceof InstancedMesh, mesh.receiveShadow].join();
      if (seen.has(key)) return;
      seen.add(key);
      renderer.compile(mesh, camera, scene);
    }),
    // A thing with its own work before a draw (water) wants the real picture.
    meshes.filter((mesh) => mesh.visible && !Object.hasOwn(mesh, "onBeforeRender") && !(mesh instanceof SkinnedMesh)).map((mesh) => () => {
      // One tiny picture of the mesh alone. Its place in the level does not change.
      const { frustumCulled } = mesh;
      const { xr, autoClear } = renderer;
      const [enabled, before] = [xr.enabled, renderer.getRenderTarget()];
      mesh.frustumCulled = false;
      alone.children = [mesh];
      xr.enabled = false;
      renderer.setRenderTarget(target);
      renderer.render(alone, camera);
      renderer.setRenderTarget(before);
      xr.enabled = enabled;
      renderer.autoClear = autoClear;
      alone.children = [];
      mesh.frustumCulled = frustumCulled;
    }),
  ];
  try {
    let began = performance.now();
    for (const step of steps.flatMap((list) => [...list])) {
      if (performance.now() - began > sliceSeconds * 1000) {
        await new Promise((resolve) => setTimeout(resolve, 4));
        if (!alive()) return;
        began = performance.now();
      }
      step();
    }
  } finally {
    target.dispose();
    plain.dispose();
  }
  await compileScene(renderer, scene, camera);
}

/**
 * Compiles the shaders of all objects in the scene, also the hidden level, with the lights of the scene.
 * The promise ends when the shaders can draw without a freeze.
 */
export async function compileScene(renderer: WebGLRenderer, scene: Scene, camera: Camera): Promise<void> {
  await renderer.compileAsync(scene, camera);
}
