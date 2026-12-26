// Draws the logo: a plastic model kit, with the letters still in their frame.
//   node docs/logo/draw.mjs [folder]      writes logo.png (transparent), into docs/logo/ without a folder
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import sharp from "sharp";

/** The size of the drawing in large pixels, and how many real pixels one of them is. */
const WIDTH = 480, HEIGHT = 336, PIXEL = 4;

function draw(THREE, WIDTH, HEIGHT) {
  const HOLE = [[1.3, 2.7], [2.5, 2.7], [2.8, 3], [2.8, 3.6], [2.5, 3.9], [1.3, 3.9]];
  const LETTERS = {
    R: [[[0, 0], [1.3, 0], [1.3, 1.6], [1.8, 1.6], [2.6, 0], [4.1, 0], [3.2, 1.75], [4, 2.5], [4, 4.2], [3.2, 5], [0, 5]], HOLE],
    E: [[[0, 0], [3.7, 0], [3.7, 1.2], [1.3, 1.2], [1.3, 1.95], [3.2, 1.95], [3.2, 3.05], [1.3, 3.05], [1.3, 3.8], [3.7, 3.8], [3.7, 5], [0, 5]]],
    T: [[[1.35, 0], [2.65, 0], [2.65, 3.8], [4, 3.8], [4, 5], [0, 5], [0, 3.8], [1.35, 3.8]]],
    F: [[[0, 0], [1.3, 0], [1.3, 1.8], [3.2, 1.8], [3.2, 3], [1.3, 3], [1.3, 3.8], [3.8, 3.8], [3.8, 5], [0, 5]]],
    P: [[[0, 0], [1.3, 0], [1.3, 1.6], [3.2, 1.6], [4, 2.4], [4, 4.2], [3.2, 5], [0, 5]], HOLE],
    S: [[[0, 0], [3.2, 0], [4, 0.8], [4, 2.3], [3.2, 3.05], [1.3, 3.05], [1.3, 3.8], [3.9, 3.8], [3.9, 5], [0.8, 5], [0, 4.2], [0, 2.7], [0.8, 1.95], [2.7, 1.95], [2.7, 1.2], [0, 1.2]]],
    K: [[[0, 0], [1.3, 0], [1.3, 1.7], [1.7, 1.7], [2.7, 0], [4.2, 0], [2.8, 2.5], [4.1, 5], [2.6, 5], [1.7, 3.2], [1.3, 3.2], [1.3, 5], [0, 5]]],
    I: [[[0, 0], [1.3, 0], [1.3, 5], [0, 5]]],
    // The O is the crosshair.
    O: [[[1.2, 0], [3.8, 0], [5, 1.2], [5, 3.8], [3.8, 5], [1.2, 5], [0, 3.8], [0, 1.2]], [[1.55, 0.9], [3.45, 0.9], [4.1, 1.55], [4.1, 3.45], [3.45, 4.1], [1.55, 4.1], [0.9, 3.45], [0.9, 1.55]]],
  };
  const plastic = new THREE.MeshLambertMaterial({ color: 0xfcb900, flatShading: true });
  const kit = new THREE.Group();
  const put = (geometry, x, y, z = 0) => { const mesh = new THREE.Mesh(geometry, plastic); mesh.position.set(x, y, z); kit.add(mesh); return mesh; };
  const plate = ([outline, ...holes], scale, depth) => {
    const points = (list) => list.map(([x, y]) => new THREE.Vector2(x * scale, y * scale));
    const shape = new THREE.Shape(points(outline));
    shape.holes = holes.map((hole) => new THREE.Path(points(hole)));
    const geometry = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: 0.28, bevelSize: 0.16, bevelOffset: -0.16, bevelSegments: 1 });
    return geometry.translate(0, 0, -depth / 2);
  };
  /** A runner of the frame, or a thin gate between the frame and a part. */
  const rod = (x1, y1, x2, y2, radius) => {
    const long = Math.hypot(x2 - x1, y2 - y1);
    put(new THREE.CylinderGeometry(radius, radius, long, 6), (x1 + x2) / 2, (y1 + y2) / 2).rotation.set(0, 0, Math.atan2(y2 - y1, x2 - x1) - Math.PI / 2);
  };
  const write = (word, x, y, scale, gap, top, bottom) => {
    for (const letter of word) {
      if (letter === " ") { x += 1.5 * scale; continue; }
      const wide = Math.max(...LETTERS[letter][0].map(([px]) => px)) * scale;
      put(plate(LETTERS[letter], scale, 1.5), x, y);
      if (letter === "O") { put(new THREE.BoxGeometry(wide * 0.9, 0.42, 0.7), x + wide / 2, y + 2.5 * scale); put(new THREE.BoxGeometry(0.42, wide * 0.9, 0.7), x + wide / 2, y + 2.5 * scale); }
      const at = { R: 0.2, F: 0.17, P: 0.17, K: 0.15 }[letter] ?? 0.5;
      const up = letter === "K" ? 0.15 : 0.5;
      if (top) rod(x + wide * up, y + 5 * scale - 0.2, x + wide * up, top, 0.2);
      if (bottom) rod(x + wide * at, y + 0.2, x + wide * at, bottom, 0.2);
      x += wide + gap;
    }
    return x - gap;
  };
  // Rows from top to bottom. The lines are the runners.
  const L = 0, R = 30.4, lines = [19.7, 12.2, 5.9, 0];
  write("RETRO", 1.7, 13.1, 1.15, 0.8, lines[0], lines[1]);
  write("FPS KIT", 1.7, 6.75, 0.95, 1.0, lines[1], 0);
  // The blaster.
  const row = 0.9;
  put(plate([[[0, 2.6], [0.5, 2.1], [1.6, 2.1], [0.9, 0], [2.7, 0], [3.4, 1.7], [4.6, 1.7], [5, 2.1], [8.6, 2.1], [8.6, 2.5], [10.2, 2.5], [10.2, 3.5], [8.6, 3.5], [8.6, 3.9], [7.7, 3.9], [7.4, 4.3], [6.6, 4.3], [6.3, 3.9], [2.2, 3.9], [1.9, 4.3], [0.9, 4.3], [0.6, 3.9], [0, 3.6]], [[4.2, 2.7], [7.4, 2.7], [7.4, 3.3], [4.2, 3.3]]], 1, 1.5), 1.7, row);
  // The wrench.
  put(plate([[[0.9, 0.2], [2.2, 0.2], [3, 0.9], [7.2, 0.9], [7.9, 0.3], [9, 0.3], [9.7, 1], [8.5, 1], [8.1, 1.5], [8.5, 2], [9.7, 2], [9, 2.7], [7.9, 2.7], [7.2, 2.1], [3, 2.1], [2.2, 2.8], [0.9, 2.8], [0.1, 2], [0.1, 1]], [[1.1, 1.1], [1.9, 1.1], [2.2, 1.5], [1.9, 1.9], [1.1, 1.9], [0.8, 1.5]]], 1, 0.9), 13, row + 0.7);
  // The first aid kit.
  put(plate([[[0.5, 0], [4.1, 0], [4.6, 0.5], [4.6, 3.1], [4.1, 3.6], [0.5, 3.6], [0, 3.1], [0, 0.5]], [[1.8, 0.7], [2.8, 0.7], [2.8, 1.3], [3.7, 1.3], [3.7, 2.3], [2.8, 2.3], [2.8, 2.9], [1.8, 2.9], [1.8, 2.3], [0.9, 2.3], [0.9, 1.3], [1.8, 1.3]]], 1.08, 0.25), 23.9, row);
  for (const [x, low, high] of [[3.4, 0, 1.2], [8.7, 5, 5.9], [14.5, 0, 1.9], [14.5, 4.2, 5.9], [21.3, 4.1, 5.9], [26.4, 4.6, 5.9], [26.4, 0, 1.1]]) rod(x, low, x, high, 0.2);
  // The frame.
  for (const y of lines) rod(L, y, R, y, 0.4);
  for (const x of [L, R]) { rod(x, 0, x, lines[0], 0.4); for (const y of lines) put(new THREE.IcosahedronGeometry(0.62, 0), x, y); }

  const scene = new THREE.Scene();
  kit.position.set(-R / 2, -lines[0] / 2, 0);
  const turn = new THREE.Group(); turn.add(kit); turn.rotation.set(-0.2, 0.3, 0.03); scene.add(turn);
  scene.add(new THREE.HemisphereLight(0xfff3cf, 0x8a3408, 1.9));
  const sun = new THREE.DirectionalLight(0xffffff, 2.6); sun.position.set(-5, 7, 12); scene.add(sun);
  const camera = new THREE.PerspectiveCamera(26, WIDTH / HEIGHT, 1, 200); camera.position.set(0, 0, 52);
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: false, preserveDrawingBuffer: true });
  renderer.setSize(WIDTH, HEIGHT, false); renderer.setClearColor(0, 0); renderer.render(scene, camera);
  return renderer.domElement.toDataURL("image/png");
}

const browser = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu"] });
const page = await browser.newPage();
const root = new URL("../../node_modules/three/build/", import.meta.url);
await page.route("http://logo/**", (route) => { const name = route.request().url().split("/").pop(); return name ? route.fulfill({ contentType: "text/javascript", body: readFileSync(new URL(name, root), "utf8") }) : route.fulfill({ contentType: "text/html", body: "" }); });
await page.goto("http://logo/");
const data = await page.evaluate(`(async () => (${draw})(await import("http://logo/three.module.js"), ${WIDTH}, ${HEIGHT}))()`);
await browser.close();

// Few colors with an ordered pattern, as on a console of 1998.
const { data: pixels, info } = await sharp(Buffer.from(data.split(",")[1], "base64")).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const PATTERN = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5], STEP = 255 / 15;
for (let i = 0; i < info.width * info.height; i++) {
  const shift = (PATTERN[(Math.floor(i / info.width) % 4) * 4 + (i % info.width % 4)] + 0.5) / 16 - 0.5;
  for (let c = 0; c < 3; c++) pixels[i * 4 + c] = Math.min(255, Math.max(0, Math.round(pixels[i * 4 + c] / STEP + shift) * STEP));
  pixels[i * 4 + 3] = pixels[i * 4 + 3] > 127 ? 255 : 0;
}
const target = join(process.argv[2] ?? import.meta.dirname, "logo.png");
const small = await sharp(pixels, { raw: { width: info.width, height: info.height, channels: 4 } }).trim().png().toBuffer();
const { width } = await sharp(small).metadata();
writeFileSync(target, await sharp(small).resize(width * PIXEL, null, { kernel: "nearest" }).png({ palette: true }).toBuffer());
console.log(target);
