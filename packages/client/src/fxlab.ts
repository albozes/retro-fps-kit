/**
 * Flash lab: a dev page that shows the muzzle flash of each weapon, in first person, from the side and on another player.
 * Open https://localhost:5173/fxlab.html while `npm run dev` runs. The build does not include this page.
 *
 * Launch flags for screenshots: `weapon`, `style`, `view` (first, side, far), `light` (day, dark), `ui=0`,
 * and `freeze=<seconds>`: fire once, stop the picture that many seconds after the shot, and set the title to "ready".
 * For hold reviews (tools/grip/tp_shots.ts): `still` (no shot), `aim=<radians>` (the aim pitch of the other player) and
 * `orbit=<yaw>,<pitch>,<distance>`: the camera looks at the chest of the other player from that side, in degrees and
 * meters. Yaw 0 is in front of the player, 90 is on the right side of the player. `focus=hand` looks at the right hand.
 */
import { BoxGeometry, Color, DirectionalLight, HemisphereLight, Mesh, PerspectiveCamera, PlaneGeometry, Scene, Vector3, WebGLRenderer } from "three";
import { DEFAULT_CHARACTER, getCharacter, getWeapon } from "@kit/sim";
import type { PlayerState, RemotePlayer } from "@kit/sim";
import feedback from "@game/data/view/feedback.json" with { type: "json" };
import look from "@game/data/view/look.json" with { type: "json" };
import flashData from "@game/data/view/muzzleFlashes.json" with { type: "json" };
import weaponData from "@game/data/weapons.json" with { type: "json" };
import { CharacterView } from "./view/characterView.ts";
import { Effects } from "./view/effects.ts";
import { createMaterial } from "./view/materials.ts";
import { loadModel } from "./view/models.ts";
import type { Model } from "./view/models.ts";
import { toWeaponModel } from "./view/weaponModel.ts";
import type { WeaponModel } from "./view/weaponModel.ts";
import { WeaponView } from "./view/weaponView.ts";

const params = new URLSearchParams(location.search);
/** `character=<id>`: the character of the third-person views (characters.json). */
const CHARACTER = params.get("character") ?? DEFAULT_CHARACTER;
const weapons = Object.entries(weaponData.weapons as Record<string, { model?: string; displayName: string }>).filter(([, weapon]) => weapon.model);
const state = {
  weapon: params.get("weapon") ?? weapons[0]![0],
  style: params.get("style") ?? flashData.style,
  view: params.get("view") ?? "first",
  light: params.get("light") ?? "dark",
  speed: Number(params.get("speed") ?? 1),
  hold: false,
};
const freeze = params.has("freeze") ? Number(params.get("freeze")) : undefined;
const still = params.has("still");
const aim = Number(params.get("aim") ?? 0);
const orbit = params.get("orbit")?.split(",").map(Number) as [number, number, number] | undefined;
// `focus=hand`: the orbit looks at the right hand of the other player, not at the chest (close views of a grip).
const focusHand = params.get("focus") === "hand";

const canvas = document.querySelector<HTMLCanvasElement>("#view")!;
const renderer = new WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new Scene();
const hemisphere = new HemisphereLight(look.light.sky, look.light.ground, look.light.ambient);
const sun = new DirectionalLight("#ffffff", look.light.sun);
sun.position.set(...(look.light.sunPosition as [number, number, number]));
scene.add(hemisphere, sun);

// A small room: floor, back wall and two pillars, so that the flash light has something to light.
const floor = new Mesh(new PlaneGeometry(30, 30), createMaterial({ color: look.levelColors.floor }));
floor.rotation.x = -Math.PI / 2;
const wall = new Mesh(new BoxGeometry(30, 6, 0.5), createMaterial({ color: look.levelColors.wall }));
wall.position.set(0, 3, -9);
scene.add(floor, wall);
for (const x of [-2.2, 2.2]) {
  const pillar = new Mesh(new BoxGeometry(0.8, 4, 0.8), createMaterial({ color: look.levelColors.cover }));
  pillar.position.set(x, 2, -3.5);
  scene.add(pillar);
}

const camera = new PerspectiveCamera(look.verticalFieldOfView, 1, 0.05, 100);
camera.rotation.order = "YXZ";
camera.position.set(0, 1.6, 0);
scene.add(camera);
const observer = new PerspectiveCamera(40, 1, 0.02, 100);

const characterModels = new Map<string, Model | undefined>();
function characterModel(character: string): Model | undefined {
  const name = getCharacter(character).model;
  if (!characterModels.has(name)) {
    characterModels.set(name, undefined);
    loadModel(name).then((model) => characterModels.set(name, model), showError);
  }
  return characterModels.get(name);
}
const weaponModels = new Map<string, WeaponModel | undefined>();
function weaponModel(weapon: string): WeaponModel | null | undefined {
  const name = getWeapon(weapon).model;
  if (name === undefined) return null;
  if (!weaponModels.has(weapon)) {
    weaponModels.set(weapon, undefined);
    loadModel(name).then((model) => weaponModels.set(weapon, toWeaponModel(weapon, model, name)), showError);
  }
  return weaponModels.get(weapon);
}

function showError(error: unknown): void {
  console.error(error);
  // Screenshot mode: the screenshot script prints console errors. The picture stays clean.
  if (params.get("ui") === "0") return;
  document.body.insertAdjacentHTML("beforeend", `<p style="position:fixed;bottom:8px;left:8px;color:#f66">${String(error)}</p>`);
}

const weaponView = new WeaponView(weaponModel, characterModel);
camera.add(weaponView.root);
const effects = new Effects(scene);
effects.maxParticles = 0;
effects.flashes.style = state.style;
let other: CharacterView | undefined;

function player(): PlayerState {
  return {
    id: 1, character: CHARACTER, weapon: state.weapon, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, onGround: true, yaw: 0, pitch: 0,
    jumpHeld: false, crouch: 0, health: 100, alive: true, respawnTicks: 0, ammo: 1, cooldownTicks: 0, reloadTicks: 0, shotCount: 0, bloom: 0, meleeTicks: 0, meleeCount: 0, blockedShots: 0,
  };
}
const OTHER = { x: 0.6, z: -5, yaw: -1.2, chest: 1.25 };
/** The other player stands 5 m in front, turned to the side, and aims to the right of the camera. */
function remote(): RemotePlayer {
  return { id: 2, character: CHARACTER, weapon: state.weapon, x: OTHER.x, y: 0, z: OTHER.z, vx: 0, vz: 0, onGround: true, yaw: OTHER.yaw, pitch: aim, alive: true, health: 100, reloadTicks: 0 };
}

function ready(): boolean {
  if (state.view === "far") return characterFailed || other?.weapon === state.weapon;
  return weaponView.weapon === state.weapon && weaponView.gripErrors() !== undefined;
}

function fire(): void {
  if (state.view === "far") {
    if (!other) return;
    other.fire();
    effects.flashes.fire(state.weapon, other.muzzleObject(), false);
    effects.tracer(other.muzzle(), other.muzzle().add(new Vector3(8, 0, 4)));
    return;
  }
  weaponView.fire();
  effects.flashes.fire(state.weapon, weaponView.muzzleObject(), true);
  // The tracer runs from the muzzle to the aim point, as in the game.
  effects.tracer(weaponView.muzzle(), camera.localToWorld(new Vector3(0, 0, -20)));
}

let kick = 0;
let holdTime = 0;
let characterFailed = false;
function step(seconds: number): void {
  const model = characterModel(CHARACTER);
  if (!other && model && !characterFailed) {
    try {
      other = new CharacterView(model, weaponModel);
      scene.add(other.root);
    } catch (error) {
      // The "Other player" view then stays empty. The other views still work.
      characterFailed = true;
      showError(error);
    }
  }
  other?.update(remote(), seconds);
  kick = weaponView.update(player(), seconds);
  weaponView.root.visible = state.view !== "far";
  if (state.hold && ready()) {
    holdTime -= seconds;
    if (holdTime <= 0) {
      fire();
      holdTime += 1 / getWeapon(state.weapon).shotsPerSecond;
    }
  }
  effects.update(seconds);
}

function draw(): void {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (canvas.width !== Math.round(width * renderer.getPixelRatio())) renderer.setSize(width, height, false);
  camera.aspect = observer.aspect = width / height;
  camera.rotation.set(kick * feedback.viewKickRadians, 0, 0);
  if (orbit && state.view === "far") {
    // The character faces -z of its model, turned by its yaw. Yaw 90 of the orbit is on its right side.
    const [yaw, pitch, distance] = orbit;
    const facing = OTHER.yaw - (yaw * Math.PI) / 180;
    const flat = Math.cos((pitch * Math.PI) / 180) * distance;
    const target = focusHand && other ? other.hand() : new Vector3(OTHER.x, OTHER.chest, OTHER.z);
    camera.position.set(target.x - Math.sin(facing) * flat, target.y + Math.sin((pitch * Math.PI) / 180) * distance, target.z - Math.cos(facing) * flat);
    camera.lookAt(target);
  }
  camera.updateProjectionMatrix();
  const dark = state.light === "dark";
  scene.background = new Color(dark ? "#191b1f" : look.fog);
  hemisphere.intensity = dark ? 0.25 : look.light.ambient;
  sun.intensity = dark ? 0.15 : look.light.sun;
  if (state.view === "side") {
    // Beside the weapon, a little in front of the muzzle, looking back at it.
    camera.updateWorldMatrix(true, true);
    const muzzle = weaponView.muzzle();
    observer.position.copy(camera.localToWorld(new Vector3(0.75, 0.08, -0.9)));
    observer.lookAt(muzzle.x, muzzle.y, muzzle.z - 0.12);
    observer.updateProjectionMatrix();
    renderer.render(scene, observer);
  } else {
    renderer.render(scene, camera);
  }
}

let last = performance.now();
function frame(now: number): void {
  const seconds = Math.min(0.1, (now - last) / 1000) * state.speed;
  last = now;
  step(seconds);
  draw();
  requestAnimationFrame(frame);
}

/** Screenshot mode: wait for the models, fire once, step to the frozen time, draw one picture. */
async function frozen(time: number): Promise<void> {
  const tick = 1 / 240;
  while (!ready()) {
    step(tick);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  for (let i = 0; i < 60; i += 1) step(tick);
  if (!still) fire();
  for (let t = 0; t < time; t += tick) step(tick);
  draw();
  document.title = "ready";
}

function buttons(id: string, options: [string, string][], key: "weapon" | "style" | "view" | "light" | "speed"): void {
  const row = document.getElementById(id)!;
  for (const [value, label] of options) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    const pressed = () => button.setAttribute("aria-pressed", String(String(state[key]) === value));
    button.addEventListener("click", () => {
      (state as Record<string, unknown>)[key] = key === "speed" ? Number(value) : value;
      effects.flashes.style = state.style;
      for (const other of row.querySelectorAll("button")) other.dispatchEvent(new Event("refresh"));
    });
    button.addEventListener("refresh", pressed);
    pressed();
    row.append(button);
  }
}

buttons("weapons", weapons.map(([id, weapon]) => [id, weapon.displayName]), "weapon");
buttons("styles", Object.keys(flashData.styles).map((name) => [name, name]), "style");
buttons("views", [["first", "First person"], ["side", "Side"], ["far", "Other player"]], "view");
buttons("grounds", [["dark", "Dark"], ["day", "Day"]], "light");
buttons("speeds", [["1", "1×"], ["0.2", "0.2×"], ["0.05", "0.05×"]], "speed");
const holdButton = document.getElementById("hold")!;
function toggleHold(): void {
  state.hold = !state.hold;
  holdTime = 0;
  holdButton.setAttribute("aria-pressed", String(state.hold));
}
document.getElementById("fire")!.addEventListener("click", fire);
holdButton.addEventListener("click", toggleHold);
addEventListener("keydown", (event) => {
  if (event.code === "Space") {
    event.preventDefault();
    fire();
  }
  if (event.code === "KeyH") toggleHold();
});
document.getElementById("bar")!.hidden = params.get("ui") === "0";

if (freeze === undefined) requestAnimationFrame(frame);
else frozen(freeze).catch(showError);
