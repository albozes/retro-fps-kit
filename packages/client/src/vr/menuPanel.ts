// The screens of the game in a headset: the title, the pause sheet, the loading screen and the end of a mission. It shows
// the picture of the open screen (pagePicture.ts) as solid things before the player (menuLayers.ts), or on one panel when
// the page names none. Without a level, the sky is around the player. A controller points at it, and its trigger
// presses the real element of the page. So the page stays the one place with the look, the texts and the rules.
import { BackSide, CanvasTexture, CircleGeometry, Color, DirectionalLight, Group, HemisphereLight, LinearFilter, LinearMipmapLinearFilter, Matrix4, Mesh, MeshBasicMaterial, PlaneGeometry, Quaternion, Scene, ShaderMaterial, SphereGeometry, SRGBColorSpace, Vector3 } from "three";
import data from "../data/vr.json" with { type: "json" };
import { token } from "./hudPanels.ts";
import { PagePicture, askPicture } from "./pagePicture.ts";
import type { Box, Layer, Spot, Taken } from "./pagePicture.ts";
import { METERS, MenuLayers } from "./menuLayers.ts";
import { MenuPointer } from "./menuPointer.ts";
import type { Object3D } from "three";
import type { Place } from "./rig.ts";

export interface Pointer {
  readonly place: Place | undefined;
  readonly pressed: boolean;
  /** The end of the finger that points, from the palm. Without it, the hand has no model yet. */
  readonly tip?: Vector3 | undefined;
}

const { meters, pixels, page: PAGE, away, readSeconds, liveSeconds, strollMeters, forwardDegrees, floorMeters } = data.menu;
const [WIDTH, HEIGHT] = pixels as [number, number];
const RAY_METERS = 6;
const SETTLE_SECONDS = 0.25;

/** The part of a canvas that fills a box, from its middle (`cover` in CSS). */
function covering(from: { width: number; height: number }, width: number, height: number): [number, number, number, number] {
  const scale = Math.max(width / from.width, height / from.height);
  const [w, h] = [width / scale, height / scale];
  return [(from.width - w) / 2, (from.height - h) / 2, w, h];
}

const tell = (element: HTMLElement, type: string) => element.dispatchEvent(new Event(type, { bubbles: true }));

export class MenuPanel {
  readonly scene = new Scene();
  /** The room of the player: all here stands still in it. */
  private readonly room = new Group();
  private readonly canvas = document.createElement("canvas");
  private readonly pen: CanvasRenderingContext2D;
  private readonly texture: CanvasTexture;
  private readonly panel: Mesh<PlaneGeometry, MeshBasicMaterial>;
  /** The place of the panel and of the things. */
  private readonly front = new Group();
  private readonly shade: Mesh<SphereGeometry, MeshBasicMaterial>;
  private readonly floor: Mesh<CircleGeometry, ShaderMaterial>;
  /** The haze under the horizon: the sky pictures end there, because a level always covers them. */
  private readonly ground: Mesh<SphereGeometry, ShaderMaterial>;
  private readonly rays: readonly MenuPointer[];
  private readonly parts: { dispose(): void }[] = [];
  private readonly page = new PagePicture();
  private readonly layers: MenuLayers;
  private floorTexture: CanvasTexture | undefined;
  /** A canvas of the page that moves, for example the cast. It lies just in front of the panel. */
  private readonly live: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private liveTexture: CanvasTexture | undefined;
  private liveWait = 0;
  /** The bright part of a bar that fills, for example the loading bar. The picture of the page has only its ground. */
  private readonly bar: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private barWidth = 0;
  /** The place of the head and the forward direction of the room for which the things stand. */
  private stood: { readonly at: Vector3; readonly ahead: Vector3 } | undefined;
  /** The things get a new forward direction for so many seconds: the first pictures can still have an old middle. */
  private again = SETTLE_SECONDS;
  private hovered: HTMLElement | undefined;
  private taken: Taken | undefined;
  /** The screen, its text and the pointed thing of the last picture. */
  private key = "";
  /** The browser makes a picture now. One at a time. */
  private busy = false;
  /** The screen of the running picture. A closed screen drops its picture. */
  private turn = 0;
  private failures = 0;
  private wait = 0;
  private open = false;
  /** The hand that points: the one that pressed last. */
  private hand = 0;
  private readonly down = [true, true];
  private dragged: Spot | undefined;
  private readonly onHover: () => void;
  private readonly onField: (field: HTMLInputElement) => void;

  constructor(onHover: () => void, onField: (field: HTMLInputElement) => void) {
    this.onHover = onHover;
    this.onField = onField;
    [this.canvas.width, this.canvas.height] = [WIDTH, HEIGHT];
    this.pen = this.canvas.getContext("2d")!;
    this.texture = new CanvasTexture(this.canvas);
    this.texture.colorSpace = SRGBColorSpace;
    this.texture.minFilter = LinearMipmapLinearFilter;
    this.texture.magFilter = LinearFilter;
    this.texture.anisotropy = 4;
    const flat = { fog: false, toneMapped: false, transparent: true } as const;
    this.panel = new Mesh(new PlaneGeometry(...(meters as [number, number])), new MeshBasicMaterial({ ...flat, map: this.texture }));
    this.panel.renderOrder = 2;
    this.panel.visible = false;
    this.live = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ ...flat, depthWrite: false }));
    this.live.position.z = 0.002;
    this.live.renderOrder = 2.5;
    this.live.visible = false;
    this.layers = new MenuLayers(this.texture);
    this.bar = new Mesh(new PlaneGeometry(1, 1).translate(0.5, 0, 0), new MeshBasicMaterial({ ...flat, color: token("--accent") }));
    this.bar.renderOrder = 2.5;
    this.bar.visible = false;
    // The panel turns to the player. The things stand in its axes, but they show without it.
    this.front.add(this.layers.root, this.live, this.bar);
    // Behind the panel, the stopped level gets darker.
    this.shade = new Mesh(new SphereGeometry(8, 16, 12), new MeshBasicMaterial({ ...flat, color: 0x000000, opacity: data.menu.shade, side: BackSide, depthWrite: false }));
    // Without a level, the player needs a floor: a person who floats gets dizzy. Its edge goes into the haze.
    this.floor = new Mesh(
      new CircleGeometry(floorMeters, 64),
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: { map: { value: null }, plain: { value: new Color(token("--surface-back")) } },
        vertexShader: "varying vec2 at;\nvoid main() { at = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
        fragmentShader: `varying vec2 at;
uniform sampler2D map;
uniform vec3 plain;
void main() {
  vec2 uv = at / ${(floorMeters * 2).toFixed(2)} + 0.5;
#ifdef WITH_MAP
  vec3 color = texture2D(map, uv).rgb;
#else
  vec3 color = plain;
#endif
  gl_FragColor = vec4(color, 1.0 - smoothstep(0.55, 1.0, length(at) / ${floorMeters.toFixed(2)}));
  #include <colorspace_fragment>
}`,
      }),
    );
    this.floor.rotation.x = -Math.PI / 2;
    this.ground = new Mesh(
      new SphereGeometry(9, 32, 32),
      new ShaderMaterial({
        side: BackSide,
        transparent: true,
        depthWrite: false,
        uniforms: { haze: { value: new Color() } },
        vertexShader: "varying vec3 way;\nvoid main() { way = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
        fragmentShader: `varying vec3 way;
uniform vec3 haze;
void main() {
  float down = -normalize(way).y;
  gl_FragColor = vec4(haze * (1.0 - 0.35 * smoothstep(0.1, 0.9, down)), smoothstep(-0.04, 0.12, down));
  #include <colorspace_fragment>
}`,
      }),
    );
    this.ground.renderOrder = -2;
    // Below the hands. All of them are transparent, so the order decides.
    this.floor.renderOrder = -1;
    this.rays = [0, 1].map(() => new MenuPointer(this.room, token("--accent")));
    // For the hands. All other things here have their own light.
    const sun = new DirectionalLight(0xffffff, 1.6);
    sun.position.set(-0.4, 1, 0.6);
    this.scene.add(new HemisphereLight(0xffffff, 0x8a8078, 1.5), sun);
    this.room.matrixAutoUpdate = false;
    this.front.add(this.panel);
    this.room.add(this.ground, this.shade, this.floor, this.front);
    this.scene.add(this.room);
    for (const mesh of [this.panel, this.live, this.bar, this.shade, this.floor, this.ground]) this.parts.push(mesh.geometry, mesh.material);
    this.parts.push(this.texture);
  }

  /** The screen closed. The next one stands at the same place. */
  close(): void {
    if (!this.open) return;
    this.open = false;
    this.key = "";
    this.turn += 1;
    this.failures = 0;
    this.taken = undefined;
    this.panel.visible = this.live.visible = this.bar.visible = false;
    this.layers.clear();
    this.hovered = this.dragged = undefined;
    this.down.fill(true);
  }

  /** The headset has a new middle. Its first pictures can still have the old one. */
  recenter(): void {
    this.again = SETTLE_SECONDS;
  }

  /** One picture. `room`: the room in the world. `overLevel`: the stopped level is behind the panel. Tells the hand that moved to another button. */
  update(root: HTMLElement, seconds: number, head: Place, room: Matrix4, pointers: readonly [Pointer, Pointer], overLevel: boolean, haze: Color): number | undefined {
    (this.ground.material.uniforms.haze!.value as Color).copy(haze);
    this.room.matrix.copy(room);
    this.shade.visible = overLevel;
    this.floor.visible = this.ground.visible = !overLevel;
    this.ground.position.copy(head.position);
    this.shade.position.copy(head.position);
    this.floor.position.set(head.position.x, 0, head.position.z);
    this.stand(head, seconds);
    this.wait -= seconds;
    if (this.wait <= 0 && !this.busy) this.read(root);
    this.lay();
    const touched = this.point(pointers, seconds);
    this.move(seconds);
    this.fill(seconds);
    this.layers.move(seconds, this.hovered);
    return touched;
  }

  /**
   * The things stand in the forward direction of the room, always at one place. The player chooses this direction in the
   * headset (a long press of the system button). A look to the side never moves them, and the next screen stands where the
   * last one stood. Only a player who walked away, sat down or stood up gets the next screen at the new place.
   */
  private stand(head: Place, seconds: number): void {
    const fresh = !this.open;
    this.open = true;
    const settles = this.again > 0 || !this.stood;
    this.again -= seconds;
    if (!settles && !(fresh && head.position.distanceTo(this.stood!.at) > strollMeters)) return;
    let ahead = this.stood?.ahead;
    if (settles) {
      ahead = new Vector3(0, 0, -1);
      // The player started with the back to the forward direction: then forward is where they look at the start.
      const look = new Vector3(0, 0, -1).applyQuaternion(head.turn).setY(0);
      if (look.lengthSq() > 0.01 && look.angleTo(ahead) > (forwardDegrees * Math.PI) / 180) ahead = look.normalize();
    }
    this.stood = { at: head.position.clone(), ahead: ahead! };
    this.front.position.copy(head.position).addScaledVector(ahead!, away);
    // In the axes of the room. `Object3D.lookAt` counts in the world, and the room can be turned there.
    this.front.quaternion.setFromRotationMatrix(new Matrix4().lookAt(head.position, this.front.position, new Vector3(0, 1, 0)));
  }

  private read(root: HTMLElement): void {
    this.wait = readSeconds;
    // The page marks its chosen button for a keyboard. Here the hand chooses.
    if (document.activeElement instanceof HTMLElement && root.contains(document.activeElement)) document.activeElement.blur();
    const key = PagePicture.keyOf(root);
    const pointed = this.hovered;
    const whole = `${key} ${this.taken?.spots.findIndex(({ element }) => element === pointed) ?? -1}`;
    if (whole === this.key) return;
    this.key = whole;
    this.busy = true;
    const { turn } = this;
    this.page
      .take(root, pointed, true)
      .then((taken) => {
        if (turn !== this.turn) return;
        this.failures = 0;
        this.taken = taken;
        this.paint(taken);
      })
      .catch((error: unknown) => {
        // A file can come late. After some tries the panel says it, so that nobody stands before an empty room.
        if (turn !== this.turn) return;
        console.error("The screen has no picture for the headset.", error);
        this.failures += 1;
        this.key = "";
        this.wait = 0.5;
        if (this.failures === 3) this.say(error instanceof Error ? error.message : String(error));
      })
      .finally(() => (this.busy = false));
  }

  private paint(taken: Taken): void {
    const { pen } = this;
    pen.clearRect(0, 0, WIDTH, HEIGHT);
    pen.drawImage(taken.image, 0, 0, WIDTH, HEIGHT);
    this.texture.needsUpdate = true;
    this.layers.show(taken.layers);
    this.panel.visible = this.layers.empty;
    this.bar.visible = taken.bar !== undefined;
    if (taken.bar) {
      const { box, inside } = taken.bar;
      const holder = this.layers.holder(inside, box);
      (holder?.root ?? this.front).add(this.bar);
      const [middle, y] = holder ? [holder.x, holder.y] : [(box.x + box.width / 2 - PAGE[0]! / 2) * METERS, (PAGE[1]! / 2 - box.y - box.height / 2) * METERS];
      this.bar.position.set(middle - (box.width * METERS) / 2, y, 0.004);
      this.bar.scale.y = box.height * METERS;
      this.barWidth = box.width * METERS;
    }
    this.live.visible = taken.live !== undefined;
    if (!taken.live) return;
    const holder = this.layers.holder(taken.live.inside, taken.live.box);
    const { x, y, width, height } = taken.live.box;
    const [wide, tall] = meters as [number, number];
    this.live.position.set(((x + width / 2) / PAGE[0]! - 0.5) * wide, (0.5 - (y + height / 2) / PAGE[1]!) * tall, 0.002);
    (holder?.root ?? this.front).add(this.live);
    if (holder) this.live.position.set(holder.x, holder.y, 0.006);
    this.live.scale.set((width / PAGE[0]!) * wide, (height / PAGE[1]!) * tall, 1);
    this.liveWait = 0;
  }

  /** The floor of the game: a canvas with `data-vr="floor"`. It is there after its files loaded. */
  private lay(): void {
    if (this.floorTexture || this.laid > 40 || !this.floor.visible) return;
    const canvas = document.querySelector<HTMLCanvasElement>('canvas[data-vr="floor"]');
    if (!canvas || (this.laid += 1) % 10 !== 1) return;
    askPicture(canvas, PAGE[0]!, PAGE[0]!);
    const copy = document.createElement("canvas");
    [copy.width, copy.height] = [1024, 1024];
    const pen = copy.getContext("2d")!;
    pen.drawImage(canvas, ...covering(canvas, 1024, 1024), 0, 0, 1024, 1024);
    // Not drawn yet.
    if (pen.getImageData(512, 512, 1, 1).data.every((value, index) => index === 3 || value === 0)) return;
    const texture = (this.floorTexture = new CanvasTexture(copy));
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = 8;
    const { material } = this.floor;
    material.uniforms.map!.value = texture;
    material.defines.WITH_MAP = "";
    material.needsUpdate = true;
  }
  private laid = 0;

  private say(message: string): void {
    const { pen } = this;
    this.layers.clear();
    pen.clearRect(0, 0, WIDTH, HEIGHT);
    pen.fillStyle = token("--text-on-dark");
    pen.font = `600 40px ${token("--font-text")}`;
    pen.textAlign = "center";
    pen.fillText(message, WIDTH / 2, HEIGHT / 2, WIDTH - 80);
    this.texture.needsUpdate = true;
    this.panel.visible = true;
  }

  /** The bar grows softly to its value. A new picture of the page for each step made the loading screen stutter. */
  private fill(seconds: number): void {
    const { bar, taken } = this;
    if (!bar.visible || !taken?.bar) return;
    const share = Number(taken.bar.element.getAttribute("aria-valuenow") ?? 0) / 100;
    const now = bar.scale.x / this.barWidth;
    bar.scale.x = Math.max(1e-4, now > share ? share : now + (share - now) * Math.min(1, seconds * 6)) * this.barWidth;
  }

  /** The next picture of the canvas that moves. */
  private move(seconds: number): void {
    const { live, taken } = this;
    this.liveWait -= seconds;
    if (!live.visible || !taken?.live || this.liveWait > 0) return;
    this.liveWait = liveSeconds;
    const { canvas, box } = taken.live;
    askPicture(canvas, box.width, box.height);
    const { width, height } = canvas;
    const old = this.liveTexture;
    if (!old || old.image !== canvas || old.userData.size !== `${width} ${height}`) {
      // The card keeps the size of its first picture.
      old?.dispose();
      const texture = new CanvasTexture(canvas);
      texture.colorSpace = SRGBColorSpace;
      texture.minFilter = LinearFilter;
      texture.generateMipmaps = false;
      texture.userData.size = `${width} ${height}`;
      const [x, y, w, h] = covering(canvas, box.width, box.height);
      texture.repeat.set(w / width, h / height);
      texture.offset.set(x / width, y / height);
      this.liveTexture = live.material.map = texture;
      live.material.needsUpdate = true;
    } else old.needsUpdate = true;
  }

  private point(pointers: readonly [Pointer, Pointer], seconds: number): number | undefined {
    this.room.updateMatrixWorld(true);
    // The things, or the one panel.
    const fronts: { readonly layer: Layer | undefined; readonly front: Object3D }[] = this.panel.visible ? [{ layer: undefined, front: this.panel }] : [...this.layers.fronts()];
    const whole: Box = { x: 0, y: 0, width: PAGE[0]!, height: PAGE[1]! };
    const unturned = this.room.getWorldQuaternion(new Quaternion()).invert();
    const spots = pointers.map(({ place, pressed, tip }, index) => {
      const ray = this.rays[index]!;
      if (!place) {
        ray.hide();
        return undefined;
      }
      const start = place.position.clone().applyMatrix4(this.room.matrixWorld);
      const ahead = new Vector3(0, 0, -1).applyQuaternion(place.turn).transformDirection(this.room.matrixWorld);
      let best: { long: number; x: number; y: number; layer: Layer | undefined; front: Object3D } | undefined;
      for (const { layer, front } of fronts) {
        const back = front.matrixWorld.clone().invert();
        const from = start.clone().applyMatrix4(back);
        const way = ahead.clone().transformDirection(back);
        if (way.z > -1e-3) continue;
        const long = from.z / -way.z;
        if (long < 0 || long > (best?.long ?? RAY_METERS)) continue;
        const { x, y, width, height } = layer?.box ?? whole;
        const [dx, dy] = [(from.x + way.x * long) / METERS, -(from.y + way.y * long) / METERS];
        if (Math.abs(dx) > width / 2 || Math.abs(dy) > height / 2) continue;
        const angle = layer?.angle ?? 0;
        best = { long, layer, front, x: x + width / 2 + dx * Math.cos(angle) - dy * Math.sin(angle), y: y + height / 2 + dx * Math.sin(angle) + dy * Math.cos(angle) };
      }
      const hit = best && { long: best.long, turn: best.front.getWorldQuaternion(new Quaternion()).premultiply(unturned) };
      ray.show(place, tip, hit, pressed, index === this.hand, seconds);
      return best;
    });
    let touched: number | undefined;
    pointers.forEach(({ pressed }, index) => {
      const fresh = pressed && !this.down[index];
      this.down[index] = pressed;
      const at = spots[index];
      if (fresh) this.hand = index;
      if (index !== this.hand) return;
      // A thing that is a button is one as a whole, also while it moves.
      const spot = at && this.taken?.spots.find(({ element }) => element === at.layer?.press) || at && this.taken?.spots.find(({ x, y, width, height }) => at.x >= x && at.x <= x + width && at.y >= y && at.y <= y + height);
      if (!pressed) this.dragged = undefined;
      if (spot?.element !== this.hovered && !this.dragged) {
        this.hovered = spot?.element;
        this.wait = 0;
        if (spot) {
          touched = index;
          this.onHover();
        }
      }
      const used = fresh ? spot : this.dragged;
      if (!at || !used) return;
      if (fresh) this.dragged = used;
      if (used.element instanceof HTMLInputElement && used.element.type === "text") {
        if (fresh) this.onField(used.element);
      } else press(used.element, Math.min(1, Math.max(0, (at.x - used.x) / used.width)), !fresh);
      // The page changed. Read it at once.
      this.wait = 0;
    });
    return touched;
  }

  /** For the tests: where a hand can press. */
  get probe(): object {
    const { taken } = this;
    if (!this.open || !taken) return {};
    const fronts = [...this.layers.fronts()];
    const spots = taken.spots.map((spot) => {
      const [x, y] = [spot.x + spot.width / 2, spot.y + spot.height / 2];
      // The smallest thing around it.
      const around = fronts.filter(({ layer }) => layer.press === spot.element || layer.element.contains(spot.element)).sort((a, b) => a.layer.box.width * a.layer.box.height - b.layer.box.width * b.layer.box.height)[0];
      const box = around?.layer.box ?? { x: 0, y: 0, width: PAGE[0]!, height: PAGE[1]! };
      const inside = around?.layer.press === spot.element ? [box.x + box.width / 2, box.y + box.height / 2] : [x, y];
      const at = (around?.front ?? this.panel).localToWorld(new Vector3((inside[0]! - box.x - box.width / 2) * METERS, (box.y + box.height / 2 - inside[1]!) * METERS, 0));
      return { id: spot.element.id, text: (spot.element.textContent.trim() || spot.element.ariaLabel) ?? "", at: at.toArray(), room: at.clone().applyMatrix4(this.room.matrixWorld.clone().invert()).toArray() };
    });
    return { busy: this.busy, spots };
  }

  dispose(): void {
    this.turn += 1;
    this.page.dispose();
    this.layers.dispose();
    this.floorTexture?.dispose();
    this.liveTexture?.dispose();
    for (const part of [...this.parts, ...this.rays]) part.dispose();
  }
}

/** Presses an element of the page. `share`: where on its width, 0 to 1. `again`: the trigger stays down (a slider follows the hand). */
function press(element: HTMLElement, share: number, again: boolean): void {
  if (element instanceof HTMLInputElement && element.type === "range") {
    const [min, max] = [Number(element.min || 0), Number(element.max || 100)];
    const before = element.value;
    // The browser puts the value on the nearest step.
    element.value = String(min + (max - min) * share);
    if (element.value !== before) tell(element, "input");
  } else if (again) return;
  else if (element instanceof HTMLSelectElement) {
    const { length } = element.options;
    if (length === 0) return;
    // A list cannot open on a picture. Each press takes the next one.
    element.selectedIndex = (element.selectedIndex + 1) % length;
    tell(element, "change");
  } else element.click();
}
