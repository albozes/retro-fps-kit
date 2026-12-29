// The marks over people and things in a headset: the name of a teammate, a triangle over a last enemy, the film. The page
// draws them on the glass of the screen. A headset has no such glass, so here they stand in the world. They show through walls.
import { CanvasTexture, Group, LinearFilter, SRGBColorSpace, Sprite, SpriteMaterial, Vector3 } from "three";
import type { PerspectiveCamera } from "three";
import data from "../data/vr.json" with { type: "json" };

export interface WorldMark {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Without a text, the mark is a triangle. */
  readonly text?: string;
  /** Letters without a ground, for a name. */
  readonly bare?: boolean;
  /** A token of the style sheet. */
  readonly color: string;
  /** It stays at the edge of the view while the player looks away. */
  readonly follows?: boolean;
}

const { height, nearMeters, farMeters, edgeDegrees } = data.marks;
const LETTERS = 44;
const PAD = 14;

function picture({ text, bare, color }: WorldMark, colorOf: (token: string) => string): CanvasTexture {
  const canvas = document.createElement("canvas");
  const pen = canvas.getContext("2d")!;
  const font = `700 ${LETTERS}px ${colorOf("--font-text")}`;
  pen.font = font;
  // Measure first: a new size of the canvas drops the font.
  const h = LETTERS + PAD * 2;
  const w = text === undefined ? h : Math.ceil(pen.measureText(text).width) + PAD * 2;
  [canvas.width, canvas.height] = [w, h];
  const [own, edge] = [colorOf(color), colorOf("--hud-text-edge")];
  pen.lineJoin = "round";
  pen.strokeStyle = edge;
  pen.lineWidth = 8;
  if (text === undefined) {
    pen.beginPath();
    pen.moveTo(8, 8);
    pen.lineTo(w - 8, 8);
    pen.lineTo(w / 2, h - 8);
    pen.closePath();
    pen.fillStyle = own;
    pen.stroke();
    pen.fill();
  } else {
    pen.font = font;
    pen.textBaseline = "middle";
    if (bare) pen.strokeText(text, PAD, h / 2);
    else {
      pen.fillStyle = own;
      pen.fillRect(0, 0, w, h);
    }
    pen.fillStyle = bare ? own : edge;
    pen.fillText(text, PAD, h / 2);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.minFilter = LinearFilter;
  texture.generateMipmaps = false;
  return texture;
}

export class WorldMarks {
  readonly root = new Group();
  private readonly shown = new Map<string, { readonly sprite: Sprite; readonly key: string }>();
  private readonly colorOf: (token: string) => string;

  constructor(colorOf: (token: string) => string) {
    this.colorOf = colorOf;
  }

  update(marks: readonly WorldMark[], camera: PerspectiveCamera): void {
    const ahead = new Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    const limit = (edgeDegrees * Math.PI) / 180;
    for (const mark of marks) {
      const key = `${mark.text} ${mark.color}`;
      let one = this.shown.get(mark.id);
      if (one?.key !== key) {
        this.remove(mark.id);
        const map = picture(mark, this.colorOf);
        const sprite = new Sprite(new SpriteMaterial({ map, depthTest: false, depthWrite: false, fog: false, toneMapped: false, transparent: true }));
        // The tip of the triangle and the foot of the letters are at the place.
        sprite.center.set(0.5, 0);
        sprite.renderOrder = 998;
        this.root.add(sprite);
        this.shown.set(mark.id, (one = { sprite, key }));
      }
      const { sprite } = one;
      const way = new Vector3(mark.x, mark.y, mark.z).sub(camera.position);
      const far = way.length();
      if (mark.follows && way.angleTo(ahead) > limit) {
        const axis = new Vector3().crossVectors(ahead, way);
        // Exactly behind the player: to the right.
        if (axis.lengthSq() < 1e-6) axis.set(0, -1, 0);
        way.copy(ahead).applyAxisAngle(axis.normalize(), limit);
      }
      // One distance for both eyes, and one size in the view. A mark far behind a wall would look like a hole in it.
      const near = Math.min(farMeters, Math.max(nearMeters, far));
      sprite.position.copy(camera.position).addScaledVector(way.normalize(), near);
      const { width: w, height: h } = (sprite.material.map as CanvasTexture).image as HTMLCanvasElement;
      sprite.scale.set((height * near * w) / h, height * near, 1);
    }
    for (const id of this.shown.keys()) if (!marks.some((mark) => mark.id === id)) this.remove(id);
  }

  /** For the tests. */
  get names(): readonly string[] {
    return [...this.shown.values()].map(({ key }) => key);
  }

  private remove(id: string): void {
    const one = this.shown.get(id);
    if (!one) return;
    one.sprite.removeFromParent();
    one.sprite.material.map?.dispose();
    one.sprite.material.dispose();
    this.shown.delete(id);
  }

  dispose(): void {
    for (const id of [...this.shown.keys()]) this.remove(id);
  }
}
