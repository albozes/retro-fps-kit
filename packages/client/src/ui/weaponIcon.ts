// The icons of the weapon picker: the side view of each weapon model as a mask (white on clear), drawn once with
// the renderer of the cast page. CSS fills the mask with ink, so the icon matches the print of the comic and the
// selected icon can take another color. A new weapon gets its icon from its model, without new art.
import { Box3, MeshBasicMaterial, OrthographicCamera, Scene, Vector3, WebGLRenderTarget } from "three";
import type { Object3D, WebGLRenderer } from "three";

/** Pixels of the icon picture. The page shows it smaller, so the edges stay smooth. */
const WIDTH = 320;
const HEIGHT = 128;
/** Air around the weapon, as a share of the picture. */
const MARGIN = 0.06;

const mask = new MeshBasicMaterial({ color: 0xffffff });

/**
 * Draws the side view of a weapon model: the muzzle points right (the model looks along -z, up is +y). Returns a PNG
 * data URL. The renderer keeps its own target and clear color.
 */
export function weaponIconUrl(renderer: WebGLRenderer, model: Object3D): string {
  const scene = new Scene();
  const weapon = model.clone(true);
  scene.add(weapon);
  scene.overrideMaterial = mask;
  scene.updateMatrixWorld(true);
  const box = new Box3().setFromObject(weapon);
  const size = box.getSize(new Vector3());
  const center = box.getCenter(new Vector3());
  // Fit the length (z) and the height (y) into the picture, with the same scale for both.
  const scale = Math.max(size.z / (WIDTH * (1 - 2 * MARGIN)), size.y / (HEIGHT * (1 - 2 * MARGIN)));
  const halfWidth = (WIDTH * scale) / 2;
  const halfHeight = (HEIGHT * scale) / 2;
  const camera = new OrthographicCamera(-halfWidth, halfWidth, halfHeight, -halfHeight, 0.01, size.x + 10);
  // From +x, looking along -x: -z (the muzzle) is to the right.
  camera.position.set(center.x + size.x / 2 + 1, center.y, center.z);
  camera.lookAt(center);
  const target = new WebGLRenderTarget(WIDTH, HEIGHT, { samples: 4 });
  const previousTarget = renderer.getRenderTarget();
  const previousClear = renderer.getClearAlpha();
  renderer.setRenderTarget(target);
  renderer.setClearAlpha(0);
  renderer.clear();
  renderer.render(scene, camera);
  const pixels = new Uint8Array(WIDTH * HEIGHT * 4);
  renderer.readRenderTargetPixels(target, 0, 0, WIDTH, HEIGHT, pixels);
  renderer.setRenderTarget(previousTarget);
  renderer.setClearAlpha(previousClear);
  target.dispose();
  // The GPU rows start at the bottom. A canvas starts at the top.
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("The weapon icon needs a 2D canvas.");
  const image = context.createImageData(WIDTH, HEIGHT);
  for (let row = 0; row < HEIGHT; row += 1) {
    image.data.set(pixels.subarray(row * WIDTH * 4, (row + 1) * WIDTH * 4), (HEIGHT - 1 - row) * WIDTH * 4);
  }
  context.putImageData(image, 0, 0);
  return canvas.toDataURL("image/png");
}
