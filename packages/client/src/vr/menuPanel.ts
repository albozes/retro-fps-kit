// The screens of the game in a headset: the title, the pause sheet, the loading screen and the end of a mission. It shows
// the picture of the open screen (pagePicture.ts) on a panel in the room. A controller points at it, and its trigger
// presses the real element of the page. So the page stays the one place with the look, the texts and the rules.
import { BackSide, CanvasTexture, CircleGeometry, Color, CylinderGeometry, Group, LinearFilter, LinearMipmapLinearFilter, Matrix4, Mesh, MeshBasicMaterial, PlaneGeometry, Quaternion, Scene, ShaderMaterial, SphereGeometry, SRGBColorSpace, Vector3 } from "three";
import data from "../data/vr.json" with { type: "json" };
import { token } from "./hudPanels.ts";
import { PagePicture, askPicture } from "./pagePicture.ts";
import type { Spot, Taken } from "./pagePicture.ts";
import type { Place } from "./rig.ts";

export interface Pointer {
  readonly place: Place | undefined;
  readonly pressed: boolean;
}

const { meters, pixels, page: PAGE, away, readSeconds, liveSeconds, turnBackDegrees, floorMeters } = data.menu;
const [WIDTH, HEIGHT] = pixels as [number, number];
const RAY_METERS = 6;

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
  private readonly shade: Mesh<SphereGeometry, MeshBasicMaterial>;
  private readonly floor: Mesh<CircleGeometry, ShaderMaterial>;
  /** The dark room around the player. */
  private readonly ground: Mesh<SphereGeometry, ShaderMaterial>;
  private readonly rays: readonly { readonly root: Group; readonly dot: Mesh }[];
  private readonly parts: { dispose(): void }[] = [];
  private readonly page = new PagePicture();
  /** A canvas of the page that moves, for example the cast. It lies just in front of the panel. */
  private readonly live: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private liveTexture: CanvasTexture | undefined;
  private liveWait = 0;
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
  /** Where the panel is, from the head. */
  private readonly ahead = new Vector3(0, 0, -1);
  private open = false;
  private aside = 0;
  /** The hand that points: the one that pressed last. */
  private hand = 0;
  private readonly down = [true, true];
  private dragged: Spot | undefined;
  private readonly onHover: () => void;

  constructor(onHover: () => void) {
    this.onHover = onHover;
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
    this.panel.add(this.live);
    // Behind the panel, the stopped level gets darker.
    this.shade = new Mesh(new SphereGeometry(8, 16, 12), new MeshBasicMaterial({ ...flat, color: 0x000000, opacity: data.menu.shade, side: BackSide, depthWrite: false }));
    // Without a level, the player needs a floor: a person who floats gets dizzy.
    this.floor = new Mesh(
      new CircleGeometry(floorMeters, 48),
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        vertexShader: "varying vec2 at;\nvoid main() { at = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
        fragmentShader: `varying vec2 at;
void main() {
  vec2 cell = abs(fract(at * 2.0) - 0.5);
  vec2 soft = fwidth(at * 2.0);
  float line = 1.0 - min(1.0, min((0.5 - cell.x) / soft.x, (0.5 - cell.y) / soft.y));
  float near = 1.0 - smoothstep(0.3, ${floorMeters.toFixed(2)}, length(at));
  gl_FragColor = vec4(vec3(0.03 + 0.4 * line), near * 0.75);
}`,
      }),
    );
    this.floor.rotation.x = -Math.PI / 2;
    // Without a level it is a dark room, as the page is dark around its things. A little light falls from the panel.
    this.ground = new Mesh(
      new SphereGeometry(9, 24, 24),
      new ShaderMaterial({
        side: BackSide,
        depthWrite: false,
        uniforms: { tint: { value: new Color(token("--surface-desk")) }, ahead: { value: this.ahead } },
        vertexShader: "varying vec3 way;\nvoid main() { way = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
        fragmentShader: `varying vec3 way;
uniform vec3 tint;
uniform vec3 ahead;
void main() {
  float glow = smoothstep(-0.2, 1.0, dot(normalize(way), ahead));
  gl_FragColor = vec4(tint * (0.25 + 0.75 * glow * glow), 1.0);
  #include <colorspace_fragment>
}`,
      }),
    );
    this.ground.renderOrder = -2;
    // Below the hands. All of them are transparent, so the order decides.
    this.floor.renderOrder = -1;
    const accent = token("--accent");
    this.rays = [0, 1].map(() => {
      const root = new Group();
      const light = new MeshBasicMaterial({ ...flat, color: accent, opacity: 0.75, depthWrite: false });
      const ray = new Mesh(new CylinderGeometry(0.0012, 0.003, 1, 8).translate(0, 0.5, 0).rotateX(-Math.PI / 2), light);
      const grip = new Mesh(new CylinderGeometry(0.014, 0.018, 0.11, 10).rotateX(-Math.PI / 2), new MeshBasicMaterial({ ...flat, color: 0x3a3a3a }));
      const dot = new Mesh(new SphereGeometry(0.009, 12, 8), new MeshBasicMaterial({ ...flat, color: accent, depthTest: false }));
      ray.name = "ray";
      ray.renderOrder = 3;
      dot.renderOrder = 4;
      root.add(ray, grip);
      this.room.add(root, dot);
      for (const mesh of [ray, grip, dot]) this.parts.push(mesh.geometry, mesh.material);
      return { root, dot };
    });
    this.room.matrixAutoUpdate = false;
    this.room.add(this.ground, this.shade, this.floor, this.panel);
    this.scene.add(this.room);
    for (const mesh of [this.panel, this.live, this.shade, this.floor, this.ground]) this.parts.push(mesh.geometry, mesh.material);
    this.parts.push(this.texture);
  }

  /** The screen closed. The next one stands in front of the player again. */
  close(): void {
    if (!this.open) return;
    this.open = false;
    this.key = "";
    this.turn += 1;
    this.failures = 0;
    this.taken = undefined;
    this.panel.visible = this.live.visible = false;
    this.hovered = this.dragged = undefined;
    this.down.fill(true);
  }

  /** One picture. `room`: the room in the world. `overLevel`: the stopped level is behind the panel. Tells the hand that moved to another button. */
  update(root: HTMLElement, seconds: number, head: Place, room: Matrix4, pointers: readonly [Pointer, Pointer], overLevel: boolean): number | undefined {
    this.room.matrix.copy(room);
    this.shade.visible = overLevel;
    this.floor.visible = this.ground.visible = !overLevel;
    this.ground.position.copy(head.position);
    this.shade.position.copy(head.position);
    this.floor.position.set(head.position.x, 0, head.position.z);
    this.stand(head, seconds);
    this.wait -= seconds;
    if (this.wait <= 0 && !this.busy) this.read(root, overLevel);
    const touched = this.point(pointers);
    this.move(seconds);
    return touched;
  }

  /** The panel stands still in the room. It comes along only when the player looks away for a while. */
  private stand(head: Place, seconds: number): void {
    const ahead = new Vector3(0, 0, -1).applyQuaternion(head.turn).setY(0);
    if (ahead.lengthSq() < 0.01) return;
    ahead.normalize();
    const to = this.panel.position.clone().sub(head.position).setY(0);
    const off = this.open && (ahead.angleTo(to) > (turnBackDegrees * Math.PI) / 180 || to.length() > away * 1.8 || to.length() < away * 0.4);
    this.aside = off ? this.aside + seconds : 0;
    if (this.open && this.aside < 0.8) return;
    this.open = true;
    this.aside = 0;
    this.panel.position.copy(head.position).addScaledVector(ahead, away);
    // In the axes of the room. `Object3D.lookAt` counts in the world, and the room can be turned there.
    this.panel.quaternion.setFromRotationMatrix(new Matrix4().lookAt(head.position, this.panel.position, new Vector3(0, 1, 0)));
    this.panel.updateMatrix();
    this.ahead.copy(ahead);
  }

  private read(root: HTMLElement, overLevel: boolean): void {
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
    const backdrop = [...document.querySelectorAll<HTMLCanvasElement>('canvas[data-vr="backdrop"]')].find((canvas) => canvas.checkVisibility());
    // Over a level or a backdrop, only the things of the screen show. A ground that is glass on the page is glass here too.
    const clear = overLevel || backdrop !== undefined || /[,/] *0?\.\d+\)$/.test(getComputedStyle(root).backgroundColor);
    this.page
      .take(root, pointed, clear)
      .then((taken) => {
        if (turn !== this.turn) return;
        this.failures = 0;
        this.taken = taken;
        this.paint(taken, backdrop);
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

  private paint(taken: Taken, backdrop: HTMLCanvasElement | undefined): void {
    const { pen } = this;
    pen.clearRect(0, 0, WIDTH, HEIGHT);
    if (backdrop) {
      askPicture(backdrop, PAGE[0]!, PAGE[1]!);
      pen.drawImage(backdrop, ...covering(backdrop, WIDTH, HEIGHT), 0, 0, WIDTH, HEIGHT);
    }
    pen.drawImage(taken.image, 0, 0, WIDTH, HEIGHT);
    this.texture.needsUpdate = true;
    this.panel.visible = true;
    this.live.visible = taken.live !== undefined;
    if (!taken.live) return;
    const { x, y, width, height } = taken.live.box;
    const [wide, tall] = meters as [number, number];
    this.live.position.set(((x + width / 2) / PAGE[0]! - 0.5) * wide, (0.5 - (y + height / 2) / PAGE[1]!) * tall, 0.002);
    this.live.scale.set((width / PAGE[0]!) * wide, (height / PAGE[1]!) * tall, 1);
    this.liveWait = 0;
  }

  private say(message: string): void {
    const { pen } = this;
    pen.clearRect(0, 0, WIDTH, HEIGHT);
    pen.fillStyle = token("--text-on-dark");
    pen.font = `600 40px ${token("--font-text")}`;
    pen.textAlign = "center";
    pen.fillText(message, WIDTH / 2, HEIGHT / 2, WIDTH - 80);
    this.texture.needsUpdate = true;
    this.panel.visible = true;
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

  private point(pointers: readonly [Pointer, Pointer]): number | undefined {
    const from = this.panel.matrix.clone().invert();
    const spots = pointers.map(({ place }, index) => {
      const { root, dot } = this.rays[index]!;
      root.visible = place !== undefined;
      dot.visible = false;
      if (!place) return undefined;
      root.position.copy(place.position);
      root.quaternion.copy(place.turn);
      const start = place.position.clone().applyMatrix4(from);
      const way = new Vector3(0, 0, -1).applyQuaternion(place.turn).applyQuaternion(new Quaternion().setFromRotationMatrix(from));
      const long = way.z < -1e-3 ? start.z / -way.z : RAY_METERS;
      const at = start.addScaledVector(way, long);
      const [u, v] = [at.x / meters[0]! + 0.5, 0.5 - at.y / meters[1]!];
      const hits = long > 0 && long < RAY_METERS && u >= 0 && u <= 1 && v >= 0 && v <= 1;
      root.getObjectByName("ray")!.scale.z = hits ? long : 0.6;
      if (!hits) return undefined;
      dot.visible = true;
      dot.position.copy(at.applyMatrix4(this.panel.matrix));
      return { x: u * PAGE[0]!, y: v * PAGE[1]! };
    });
    let touched: number | undefined;
    pointers.forEach(({ pressed }, index) => {
      const fresh = pressed && !this.down[index];
      this.down[index] = pressed;
      const at = spots[index];
      if (fresh) this.hand = index;
      if (index !== this.hand) return;
      const spot = at && this.taken?.spots.find(({ x, y, width, height }) => at.x >= x && at.x <= x + width && at.y >= y && at.y <= y + height);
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
      press(used.element, Math.min(1, Math.max(0, (at.x - used.x) / used.width)), !fresh);
      // The page changed. Read it at once.
      this.wait = 0;
    });
    return touched;
  }

  /** For the tests. */
  get probe(): object {
    const [width, height] = meters as [number, number];
    const { taken } = this;
    if (!this.open || !taken) return {};
    const at = ({ x, y, width: w, height: h }: Spot) => new Vector3(((x + w / 2) / PAGE[0]! - 0.5) * width, (0.5 - (y + h / 2) / PAGE[1]!) * height, 0);
    return { busy: this.busy, spots: taken.spots.map((spot) => ({ id: spot.element.id, text: (spot.element.textContent.trim() || spot.element.ariaLabel) ?? "", at: this.panel.localToWorld(at(spot)).toArray(), room: at(spot).applyMatrix4(this.panel.matrix).toArray() })) };
  }

  dispose(): void {
    this.turn += 1;
    this.page.dispose();
    this.liveTexture?.dispose();
    for (const part of this.parts) part.dispose();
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
