// The screens of the game in a headset: the title, the pause sheet, the loading screen and the end of a mission. It draws the
// open screen of the page (pageReader.ts) on a panel in the room. A controller points at it, and its trigger presses the
// real element of the page. So the page stays the one place with the texts and the rules.
import { BackSide, CanvasTexture, CircleGeometry, CylinderGeometry, Group, LinearFilter, LinearMipmapLinearFilter, Matrix4, Mesh, MeshBasicMaterial, PlaneGeometry, Quaternion, Scene, ShaderMaterial, SphereGeometry, SRGBColorSpace, Vector3 } from "three";
import data from "../data/vr.json" with { type: "json" };
import { linesOf, token } from "./hudPanels.ts";
import { readScreen } from "./pageReader.ts";
import type { Item, PageScreen, Picture } from "./pageReader.ts";
import type { Place } from "./rig.ts";

/** A part of the panel that reacts. `share`: where on its width the player points, 0 to 1. */
interface Spot {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly element: HTMLElement;
  /** `again`: the trigger stays down (a slider follows the hand). */
  readonly press: (share: number, again: boolean) => void;
}

export interface Pointer {
  readonly place: Place | undefined;
  readonly pressed: boolean;
}

const { meters, pixels, away, readSeconds, turnBackDegrees, floorMeters } = data.menu;
const [WIDTH, HEIGHT] = pixels as [number, number];
const PAD = 60;
const RAY_METERS = 6;

/** The buttons with the same row on the page. In a list, each button has its own `li`. */
const rowOf = (element: HTMLElement): Element | null | undefined => (element.parentElement?.tagName === "LI" ? element.parentElement.parentElement : element.parentElement);
/** The width of a picture button at the scale 1, in pixels. */
const CARD_PIXELS = 290;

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
  /** Under the horizon it is dark: the sky pictures end there, because a level always covers them. */
  private readonly ground: Mesh<SphereGeometry, ShaderMaterial>;
  private readonly rays: readonly { readonly root: Group; readonly dot: Mesh }[];
  private readonly parts: { dispose(): void }[] = [];
  private readonly color = { back: token("--sheet-back"), rule: token("--rule"), text: token("--text-on-dark"), soft: token("--text-on-dark-muted"), bright: token("--accent-bright"), accent: token("--accent") };
  private readonly fonts = { text: token("--font-text"), display: token("--font-display") };
  private readonly plates = new Map<string, HTMLImageElement>();
  private spots: Spot[] = [];
  private hovered: HTMLElement | undefined;
  private shown: PageScreen | undefined;
  private key = "";
  private pictures: readonly (Picture | undefined)[] = [];
  private wait = 0;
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
    this.ground = new Mesh(
      new SphereGeometry(9, 24, 24),
      new ShaderMaterial({
        side: BackSide,
        transparent: true,
        depthWrite: false,
        vertexShader: "varying vec3 way;\nvoid main() { way = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
        fragmentShader: "varying vec3 way;\nvoid main() { gl_FragColor = vec4(vec3(0.012), 1.0 - smoothstep(-0.3, 0.0, normalize(way).y)); }",
      }),
    );
    this.ground.renderOrder = -2;
    // Below the hands. All of them are transparent, so the order decides.
    this.floor.renderOrder = -1;
    this.rays = [0, 1].map(() => {
      const root = new Group();
      const light = new MeshBasicMaterial({ ...flat, color: this.color.accent, opacity: 0.75, depthWrite: false });
      const ray = new Mesh(new CylinderGeometry(0.0012, 0.003, 1, 8).translate(0, 0.5, 0).rotateX(-Math.PI / 2), light);
      const grip = new Mesh(new CylinderGeometry(0.014, 0.018, 0.11, 10).rotateX(-Math.PI / 2), new MeshBasicMaterial({ ...flat, color: 0x3a3a3a }));
      const dot = new Mesh(new SphereGeometry(0.009, 12, 8), new MeshBasicMaterial({ ...flat, color: this.color.accent, depthTest: false }));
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
    for (const mesh of [this.panel, this.shade, this.floor, this.ground]) this.parts.push(mesh.geometry, mesh.material);
    this.parts.push(this.texture);
  }

  /** The screen closed. The next one stands in front of the player again. */
  close(): void {
    if (!this.open) return;
    this.open = false;
    this.key = "";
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
    if (this.wait <= 0) this.read(root);
    const touched = this.point(pointers);
    this.draw();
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
  }

  private read(root: HTMLElement): void {
    this.wait = readSeconds;
    // The page marks its chosen button for a keyboard. Here the hand chooses.
    if (document.activeElement instanceof HTMLElement && root.contains(document.activeElement)) document.activeElement.blur();
    this.shown = readScreen(root);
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
      return { x: u * WIDTH, y: v * HEIGHT };
    });
    let touched: number | undefined;
    pointers.forEach(({ pressed }, index) => {
      const fresh = pressed && !this.down[index];
      this.down[index] = pressed;
      const at = spots[index];
      if (fresh) this.hand = index;
      if (index !== this.hand) return;
      const spot = at && this.spots.find(({ x, y, width, height }) => at.x >= x && at.x <= x + width && at.y >= y && at.y <= y + height);
      if (!pressed) this.dragged = undefined;
      if (spot?.element !== this.hovered && !this.dragged) {
        this.hovered = spot?.element;
        if (spot) {
          touched = index;
          this.onHover();
        }
      }
      const used = fresh ? spot : this.dragged;
      if (!at || !used) return;
      if (fresh) this.dragged = used;
      used.press(Math.min(1, Math.max(0, (at.x - used.x) / used.width)), !fresh);
      // The page changed. Read it at once.
      this.wait = 0;
    });
    return touched;
  }

  private draw(): void {
    const { shown } = this;
    if (!shown) return;
    const plain = (item: Item) => ({ ...item, element: undefined, picture: undefined, less: undefined, more: undefined });
    const key = JSON.stringify([shown.columns.map((column) => column.map(plain)), this.plates.size, [...this.plates.values()].filter(({ complete }) => complete).length, this.spots.findIndex(({ element }) => element === this.hovered)]);
    const pictures = [shown.picture, shown.backdrop];
    if (key === this.key && pictures.every((one, index) => one === this.pictures[index])) return;
    this.key = key;
    this.pictures = pictures;
    const { pen, color } = this;
    pen.clearRect(0, 0, WIDTH, HEIGHT);
    pen.save();
    pen.beginPath();
    pen.roundRect(3, 3, WIDTH - 6, HEIGHT - 6, 26);
    pen.clip();
    pen.fillStyle = color.back;
    pen.fillRect(0, 0, WIDTH, HEIGHT);
    if (shown.backdrop) {
      this.fill(shown.backdrop, 0, 0, WIDTH, HEIGHT, true);
      // The letters stand on the dark side.
      const dark = pen.createLinearGradient(0, 0, WIDTH, 0);
      for (const [at, share] of [[0, 0.92], [0.42, 0.74], [0.8, 0.1]] as const) dark.addColorStop(at, `rgb(0 0 0 / ${share})`);
      pen.fillStyle = dark;
      pen.fillRect(0, 0, WIDTH, HEIGHT);
    }
    pen.restore();
    pen.lineWidth = 3;
    pen.strokeStyle = color.rule;
    pen.beginPath();
    pen.roundRect(3, 3, WIDTH - 6, HEIGHT - 6, 26);
    pen.stroke();

    this.spots = [];
    const inner = WIDTH - PAD * 2;
    const { columns, picture } = shown;
    let left = PAD;
    let room = inner;
    if (picture) {
      const wide = inner * 0.5;
      this.fill(picture, PAD, PAD, wide, HEIGHT - PAD * 2, false);
      left += wide + PAD;
      room -= wide + PAD;
    } else if (shown.backdrop) room = inner * 0.6;
    if (columns.length < 2) this.column(columns[0] ?? [], left, room);
    else {
      const first = (room - PAD) * 0.34;
      this.column(columns[0]!, left, first);
      this.column(columns[1]!, left + first + PAD, room - PAD - first);
    }
    this.texture.needsUpdate = true;
  }

  /** Draws a picture into a box. `cover`: it fills the box and loses its edges. */
  private fill(picture: Picture, x: number, y: number, width: number, height: number, cover: boolean): void {
    const [w, h] = picture instanceof HTMLImageElement ? [picture.naturalWidth, picture.naturalHeight] : [picture.width, picture.height];
    if (!w || !h) return;
    if (cover) {
      const scale = Math.max(width / w, height / h);
      // The left side has the text, so the right part of the picture stays in view.
      this.pen.drawImage(picture, (w - width / scale) * 0.75, (h - height / scale) / 2, width / scale, height / scale, x, y, width, height);
      return;
    }
    const scale = Math.min(width / w, height / h);
    const [wide, tall] = [w * scale, h * scale];
    this.pen.drawImage(picture, x + (width - wide) / 2, y + (height - tall) / 2, wide, tall);
    this.pen.lineWidth = 3;
    this.pen.strokeStyle = this.color.rule;
    this.pen.strokeRect(x + (width - wide) / 2, y + (height - tall) / 2, wide, tall);
  }

  /** The items from the top down, in the middle of the height. A long list gets smaller. */
  private column(items: readonly Item[], x: number, width: number): void {
    const most = HEIGHT - PAD * 2;
    // A short list gets larger, so that it is easy to read and to hit.
    let scale = 1.3;
    let height = this.stack(items, x, 0, width, scale, false);
    while (height > most && scale > 0.55) {
      scale -= 0.05;
      height = this.stack(items, x, 0, width, scale, false);
    }
    this.stack(items, x, PAD + Math.max(0, (most - height) / 2), width, scale, true);
  }

  /** Puts the items below each other. Gives the height. `real`: false only measures. */
  private stack(items: readonly Item[], x: number, top: number, width: number, scale: number, real: boolean): number {
    const { pen, color, fonts } = this;
    let y = top;
    const size = 34 * scale;
    const gap = 16 * scale;
    pen.textBaseline = "middle";
    const lines = (text: string, font: string, tall: number, fill: string) => {
      pen.font = font;
      for (const line of linesOf(pen, text, width)) {
        if (real) {
          pen.fillStyle = fill;
          pen.textAlign = "left";
          pen.fillText(line, x, y + tall / 2);
        }
        y += tall;
      }
    };
    const pair = (name: string, value: string) => {
      pen.font = `500 ${size}px ${fonts.text}`;
      pen.textAlign = "left";
      pen.fillStyle = color.soft;
      if (real) pen.fillText(name, x, y + size * 0.75, width * 0.5);
      pen.textAlign = "right";
      pen.fillStyle = color.text;
      if (real) pen.fillText(value, x + width, y + size * 0.75, width * 0.62);
      pen.textAlign = "left";
    };
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i]!;
      if (item.kind === "title" || item.kind === "heading") {
        const style = getComputedStyle(item.element);
        const letters = (item.kind === "title" ? 74 : 44) * scale;
        lines(item.text, `${style.fontWeight} ${letters}px ${style.fontFamily}`, letters * 1.1, item.kind === "title" ? color.bright : color.accent);
      } else if (item.kind === "text") lines(item.text, `500 ${size}px ${fonts.text}`, size * 1.3, color.text);
      else if (item.kind === "fact") {
        pair(item.name, item.value);
        y += size * 1.5;
        if (real) {
          pen.globalAlpha = 0.4;
          pen.fillStyle = color.rule;
          pen.fillRect(x, y, width, 2);
          pen.globalAlpha = 1;
        }
        y -= gap - 4;
      } else if (item.kind === "picture") {
        const { naturalWidth, naturalHeight } = item.element;
        const wide = Math.min(width, 620 * scale);
        const tall = (wide * naturalHeight) / naturalWidth;
        if (real) pen.drawImage(item.element, x, y, wide, tall);
        y += tall + gap;
      } else if (item.kind === "bar") {
        if (real) {
          pen.fillStyle = color.rule;
          pen.fillRect(x, y, width, 14);
          pen.fillStyle = color.accent;
          pen.fillRect(x, y, width * item.share, 14);
        }
        y += 14;
      } else if (item.kind === "button" || item.kind === "tab") {
        // The buttons of one row of the page that fit side by side.
        const row = [item];
        for (let next = items[i + 1]; next && next.kind === item.kind && next.element.parentElement === item.element.parentElement; next = items[i + 1 + row.length - 1]) {
          const all = [...row, next];
          if (item.kind === "button" && all.reduce((sum, one) => sum + this.wide(one.text, one.element, scale) + gap, -gap) > width) break;
          row.push(next as typeof item);
          if (i + row.length >= items.length) break;
        }
        i += row.length - 1;
        const tall = (item.kind === "tab" ? 66 : 84) * scale;
        let at = x;
        for (const one of row) {
          const wide = item.kind === "tab" ? (width - gap * (row.length - 1)) / row.length : Math.min(width, this.wide(one.text, one.element, scale));
          if (real) this.button(one, at, y, wide, tall, scale);
          at += wide + gap;
        }
        y += tall;
      } else if (item.kind === "card") {
        const row = [item];
        for (let next = items[i + 1]; next?.kind === "card" && rowOf(next.element) === rowOf(item.element); next = items[i + row.length]) row.push(next);
        i += row.length - 1;
        const wide = Math.min(CARD_PIXELS * scale, (width - gap * (row.length - 1)) / row.length);
        const name = 60 * scale;
        const tall = Math.max(...row.map(({ picture }) => (wide * picture.naturalHeight) / picture.naturalWidth));
        if (real) row.forEach((card, index) => this.card(card, x + index * (wide + gap), y, wide, tall, name, scale));
        y += tall + name;
      } else if (item.kind === "stepper" || item.kind === "range" || item.kind === "choice" || item.kind === "switch") {
        const tall = 62 * scale;
        if (real) this.setting(item, x, y, width, tall, size);
        y += tall;
      }
      y += gap;
    }
    return y - gap - top;
  }

  private letters(element: HTMLElement, scale: number): string {
    const style = getComputedStyle(element);
    return `${style.fontWeight} ${(element.getAttribute("role") === "tab" ? 30 : 38) * scale}px ${style.fontFamily}`;
  }

  private wide(text: string, element: HTMLElement, scale: number): number {
    this.pen.font = this.letters(element, scale);
    return Math.max(260 * scale, this.pen.measureText(text).width + 84 * scale);
  }

  private button({ text, element, off, chosen }: Extract<Item, { kind: "button" | "tab" }>, x: number, y: number, width: number, height: number, scale: number): void {
    const { pen, color } = this;
    const style = getComputedStyle(element);
    pen.save();
    if (off) pen.globalAlpha = 0.4;
    this.plate(style, x, y, width, height, scale);
    pen.font = this.letters(element, scale);
    pen.textAlign = "center";
    // A button without a plate has letters for the paper of the page. The panel is dark.
    const bare = style.borderImageSource === "none" && /, 0\)$|^transparent$/.test(style.backgroundColor);
    pen.fillStyle = bare ? color.text : style.color;
    pen.fillText(text, x + width / 2, y + height / 2, width - 30 * scale);
    pen.restore();
    pen.textAlign = "left";
    if (chosen) {
      pen.fillStyle = color.accent;
      pen.fillRect(x + 8, y + height + 3, width - 16, 5);
    }
    if (off) return;
    this.spots.push({ x, y, width, height, element, press: (_, again) => !again && element.click() });
    this.mark(element, x, y, width, height);
  }

  private card({ text, element, off, picture }: Extract<Item, { kind: "card" }>, x: number, y: number, width: number, tall: number, name: number, scale: number): void {
    const { pen, color, fonts } = this;
    pen.save();
    if (off) pen.globalAlpha = 0.4;
    pen.drawImage(picture, x, y, width, (width * picture.naturalHeight) / picture.naturalWidth);
    pen.font = `600 ${32 * scale}px ${fonts.display}`;
    pen.textAlign = "center";
    pen.fillStyle = element === this.hovered ? color.bright : color.text;
    pen.fillText(text, x + width / 2, y + tall + name * 0.55, width);
    pen.restore();
    pen.textAlign = "left";
    if (off) return;
    this.spots.push({ x, y, width, height: tall + name, element, press: (_, again) => !again && element.click() });
    this.mark(element, x, y, width, tall + name);
  }

  /** The hand points here. */
  private mark(element: HTMLElement, x: number, y: number, width: number, height: number): void {
    if (element !== this.hovered) return;
    this.pen.lineWidth = 6;
    this.pen.strokeStyle = this.color.accent;
    this.pen.beginPath();
    this.pen.roundRect(x - 7, y - 7, width + 14, height + 14, 14);
    this.pen.stroke();
  }

  private setting(item: Extract<Item, { kind: "range" | "choice" | "switch" | "stepper" }>, x: number, y: number, width: number, height: number, size: number): void {
    const { pen, color, fonts } = this;
    const middle = y + height / 2;
    pen.font = `500 ${size}px ${fonts.text}`;
    pen.fillStyle = color.text;
    pen.textAlign = "left";
    pen.fillText(item.text, x, middle, width * 0.44);
    const [left, wide] = [x + width * 0.47, width * 0.53];
    const spot = (press: Spot["press"], from = left, room = wide) => {
      this.spots.push({ x: from, y, width: room, height, element: item.element, press });
      this.mark(item.element, from, y, room, height);
    };
    if (item.kind === "range") {
      const { element } = item;
      const track = wide * 0.72;
      pen.fillStyle = color.rule;
      pen.fillRect(left, middle - 5, track, 10);
      pen.fillStyle = color.accent;
      pen.fillRect(left, middle - 5, track * item.share, 10);
      pen.beginPath();
      pen.arc(left + track * item.share, middle, height * 0.3, 0, Math.PI * 2);
      pen.fill();
      pen.textAlign = "right";
      pen.fillStyle = color.text;
      pen.fillText(item.value, x + width, middle);
      spot((share) => {
        const [min, max] = [Number(element.min || 0), Number(element.max || 100)];
        const before = element.value;
        // The browser puts the value on the nearest step.
        element.value = String(min + (max - min) * share);
        if (element.value !== before) tell(element, "input");
      }, left, track);
    } else if (item.kind === "choice" || item.kind === "stepper") {
      pen.textAlign = "center";
      pen.fillText(item.value, left + wide / 2, middle, wide - height * 2);
      pen.fillStyle = color.accent;
      pen.fillText("\u25C0", left + height / 2, middle);
      pen.fillText("\u25B6", left + wide - height / 2, middle);
      spot((share, again) => {
        if (again) return;
        if (item.kind === "stepper") return (share < 0.5 ? item.less : item.more).click();
        const { element } = item;
        const { length } = element.options;
        if (length === 0) return;
        element.selectedIndex = (element.selectedIndex + (share < 0.5 ? -1 : 1) + length) % length;
        tell(element, "change");
      });
    } else {
      const side = height * 0.66;
      pen.lineWidth = 4;
      pen.strokeStyle = color.accent;
      pen.strokeRect(left, middle - side / 2, side, side);
      pen.fillStyle = color.accent;
      if (item.on) pen.fillRect(left + 9, middle - side / 2 + 9, side - 18, side - 18);
      spot((_, again) => !again && item.element.click(), left, side);
    }
    pen.textAlign = "left";
  }

  /** The plate of a button, as the page draws it: its border picture in nine parts, or its color. */
  private plate(style: CSSStyleDeclaration, x: number, y: number, width: number, height: number, scale: number): void {
    const { pen } = this;
    const source = style.borderImageSource;
    const url = /^url\("?(.*?)"?\)$/.exec(source)?.[1];
    const picture = url === undefined ? undefined : this.picture(url);
    if (picture?.naturalWidth) {
      const cuts = (style.borderImageSlice.match(/[\d.]+/g) ?? ["1"]).map(Number);
      const [t = 1, r = t, b = t, l = r] = cuts;
      // The corners keep the size that they have beside the letters on the page.
      const edges = (style.borderImageWidth.match(/[\d.]+(?=px)/g) ?? ["12"]).map((value) => Math.min(height / 2, (Number(value) * 38 * scale) / Number.parseFloat(style.fontSize)));
      const [et = 12, er = et, eb = et, el = er] = edges;
      const [w, h] = [picture.naturalWidth, picture.naturalHeight];
      const [sx, sw, dx, dw] = [[0, l, w - r], [l, w - l - r, r], [x, x + el, x + width - er], [el, width - el - er, er]] as const;
      const [sy, sh, dy, dh] = [[0, t, h - b], [t, h - t - b, b], [y, y + et, y + height - eb], [et, height - et - eb, eb]] as const;
      for (const i of [0, 1, 2] as const) for (const j of [0, 1, 2] as const) if (sw[i] > 0 && sh[j] > 0 && dw[i] > 0 && dh[j] > 0) pen.drawImage(picture, sx[i], sy[j], sw[i], sh[j], dx[i], dy[j], dw[i], dh[j]);
      return;
    }
    const flat = /rgba?\([^)]*\)/.exec(source)?.[0] ?? style.backgroundColor;
    pen.fillStyle = flat;
    pen.strokeStyle = this.color.rule;
    pen.lineWidth = 2;
    pen.beginPath();
    pen.roundRect(x, y, width, height, 8);
    pen.fill();
    pen.stroke();
  }

  private picture(url: string): HTMLImageElement {
    let picture = this.plates.get(url);
    if (!picture) {
      picture = new Image();
      picture.src = url;
      this.plates.set(url, picture);
    }
    return picture;
  }

  /** For the tests. */
  get probe(): object {
    const [width, height] = meters as [number, number];
    return this.open
      ? { texts: this.shown?.columns.flat().map((item) => ("text" in item ? item.text : "name" in item ? `${item.name}: ${item.value}` : item.kind)), spots: this.spots.map(({ element, x, y, width: w, height: h }) => ({ id: element.id, text: element.textContent.trim(), at: this.panel.localToWorld(new Vector3(((x + w / 2) / WIDTH - 0.5) * width, (0.5 - (y + h / 2) / HEIGHT) * height, 0)).toArray(), room: new Vector3(((x + w / 2) / WIDTH - 0.5) * width, (0.5 - (y + h / 2) / HEIGHT) * height, 0).applyMatrix4(this.panel.matrix).toArray() })) }
      : {};
  }

  dispose(): void {
    for (const part of this.parts) part.dispose();
  }
}
