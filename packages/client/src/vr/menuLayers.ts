// The parts of a menu in a headset. Each part of the page with the style `--vr-depth` is a solid thing of its own that
// stands before the player: a book, a plate, a name. All of them take their front from the one picture of the page. They
// stand on an arc around the player. A part inside another part stands out of it.
import { BoxGeometry, BufferAttribute, Color, Group, Mesh, MeshBasicMaterial, PlaneGeometry } from "three";
import type { Object3D, Texture } from "three";
import data from "../data/vr.json" with { type: "json" };
import type { Box, Layer } from "./pagePicture.ts";

const PAGE = data.menu.page as [number, number];
/** Meters for one pixel of the page. */
export const METERS = data.menu.meters[0]! / PAGE[0];
const { away, liftMeters, liftSeconds, slices, facing } = data.menu;

interface Part {
  readonly root: Group;
  layer: Layer;
  /** What the shape was made for. */
  shape: string;
  meshes: Mesh[];
  lift: number;
  base: number;
}

const middleOf = ({ x, y, width, height }: Box): [number, number] => [x + width / 2, y + height / 2];

export class MenuLayers {
  readonly root = new Group();
  private readonly parts = new Map<HTMLElement, Part>();
  private readonly front: MeshBasicMaterial;
  /** The front of a free form: faint dust around a drawn name must not show. */
  private readonly free: MeshBasicMaterial;

  constructor(texture: Texture) {
    // The soft edges of a picture must not hide the things behind them.
    this.front = new MeshBasicMaterial({ map: texture, transparent: true, alphaTest: 0.04, fog: false, toneMapped: false });
    this.free = this.front.clone();
    this.free.alphaTest = 0.3;
  }

  get empty(): boolean {
    return this.parts.size === 0;
  }

  show(layers: readonly Layer[]): void {
    const kept = new Set(layers.map(({ element }) => element));
    for (const [element, part] of this.parts) if (!kept.has(element)) this.drop(element, part);
    for (const layer of layers) {
      let part = this.parts.get(layer.element);
      if (!part) this.parts.set(layer.element, (part = { root: new Group(), layer, shape: "", meshes: [], lift: 0, base: 0 }));
      part.layer = layer;
      const above = layer.inside && this.parts.get(layer.inside);
      (above ? above.root : this.root).add(part.root);
      this.stand(part, above || undefined);
      this.form(part, above !== undefined);
    }
  }

  private stand(part: Part, above: Part | undefined): void {
    const { box, angle, depth, turn } = part.layer;
    const [x, y] = middleOf(box);
    if (above) {
      const [ax, ay] = middleOf(above.layer.box);
      const [dx, dy, back] = [(x - ax) * METERS, (ay - y) * METERS, above.layer.angle];
      part.root.position.set(dx * Math.cos(back) - dy * Math.sin(back), dx * Math.sin(back) + dy * Math.cos(back), depth);
      part.root.rotation.set(0, turn, above.layer.angle - angle);
      part.base = depth;
    } else {
      const side = ((x - PAGE[0] / 2) * METERS) / away;
      const far = away - depth;
      part.root.position.set(Math.sin(side) * far, (PAGE[1] / 2 - y) * METERS, away - Math.cos(side) * far);
      // It turns to the player, but not all the way, so its sides show.
      part.root.rotation.set(0, turn - side * facing, -angle, "YXZ");
      part.base = 0;
    }
  }

  private form(part: Part, inside: boolean): void {
    const { box, thick, edge, shape } = part.layer;
    const key = JSON.stringify([box, part.layer.angle, thick, edge, shape]);
    if (key === part.shape) return;
    part.shape = key;
    this.strip(part);
    const [width, height] = [box.width * METERS, box.height * METERS];
    // The front lies in a group that comes to the hand.
    const front = new Mesh(this.cut(part.layer, width, height), shape ? this.free : this.front);
    part.meshes.push(front);
    if (thick > 0 && shape) {
      // A name or another free form: its dark copies behind it make its sides.
      const side = this.free.clone();
      side.transparent = false;
      side.alphaTest = 0.5;
      side.color = new Color(edge);
      for (let i = 1; i <= slices; i += 1) {
        const slice = new Mesh(front.geometry.clone(), side);
        slice.position.z = (-thick * i) / slices;
        part.meshes.push(slice);
      }
    } else if (thick > 0) {
      const deep = thick + (inside ? liftMeters : 0);
      // On another thing, it covers its flat picture there. Alone, round corners must not show the box.
      const rim = inside ? 0.005 : -0.006;
      const solid = new BoxGeometry(width + rim, height + rim, deep).translate(0, 0, -deep / 2 - 0.001);
      // Light from above. The order of the faces: right, left, top, bottom, front, back.
      const [base, light] = [new Color(edge), [0.62, 0.62, 1, 0.38, 0.5, 0.3]];
      const colors = new Float32Array(solid.getAttribute("position").count * 3);
      for (let i = 0; i < colors.length / 3; i += 1) base.clone().multiplyScalar(light[Math.floor(i / 4)]!).toArray(colors, i * 3);
      solid.setAttribute("color", new BufferAttribute(colors, 3));
      part.meshes.push(new Mesh(solid, new MeshBasicMaterial({ vertexColors: true, fog: false, toneMapped: false })));
    }
    part.root.add(...part.meshes);
  }

  /** A plane with its piece of the picture. A thing that lies askew on the page has a straight front here, and the root turns it. */
  private cut({ box, angle }: Layer, width: number, height: number): PlaneGeometry {
    const plane = new PlaneGeometry(width, height);
    const [x, y] = middleOf(box);
    const [at, uv] = [plane.getAttribute("position"), plane.getAttribute("uv")];
    for (let i = 0; i < at.count; i += 1) {
      const [dx, dy] = [at.getX(i) / METERS, -at.getY(i) / METERS];
      uv.setXY(i, (x + dx * Math.cos(angle) - dy * Math.sin(angle)) / PAGE[0], 1 - (y + dx * Math.sin(angle) + dy * Math.cos(angle)) / PAGE[1]);
    }
    return plane;
  }

  /** The pointed thing comes to the player. */
  move(seconds: number, pointed: HTMLElement | undefined): void {
    for (const [element, part] of this.parts) {
      const to = pointed !== undefined && part.layer.press === pointed && !pointed.contains(element.parentElement?.closest("button") ?? null) ? 1 : 0;
      part.lift += Math.sign(to - part.lift) * Math.min(Math.abs(to - part.lift), seconds / liftSeconds);
      const soft = part.lift * part.lift * (3 - 2 * part.lift) * liftMeters;
      if (part.layer.inside) part.root.position.z = part.base + soft;
      else for (const mesh of part.meshes) mesh.position.z = (mesh.userData.z ??= mesh.position.z) + soft;
    }
  }

  /** The parts, for the hands: what they are and where their front is. */
  *fronts(): Iterable<{ readonly layer: Layer; readonly front: Object3D }> {
    for (const { layer, meshes } of this.parts.values()) yield { layer, front: meshes[0]! };
  }

  /** The thing that holds a part of the page, and its place on it in meters. */
  holder(inside: HTMLElement | undefined, box: Box): { readonly root: Object3D; readonly x: number; readonly y: number } | undefined {
    const part = inside && this.parts.get(inside);
    if (!part) return undefined;
    const [[x, y], [ax, ay]] = [middleOf(box), middleOf(part.layer.box)];
    return { root: part.root, x: (x - ax) * METERS, y: (ay - y) * METERS };
  }

  private strip(part: Part): void {
    for (const { geometry, material } of part.meshes) {
      geometry.dispose();
      if (material !== this.front && material !== this.free) (material as MeshBasicMaterial).dispose();
    }
    part.root.remove(...part.meshes);
    part.meshes = [];
  }

  private drop(element: HTMLElement, part: Part): void {
    this.strip(part);
    part.root.removeFromParent();
    this.parts.delete(element);
  }

  clear(): void {
    for (const [element, part] of [...this.parts]) this.drop(element, part);
  }

  dispose(): void {
    this.clear();
    this.front.dispose();
    this.free.dispose();
  }
}
