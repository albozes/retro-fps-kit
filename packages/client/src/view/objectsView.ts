// The objects of a level that have no own model (`Level.objects`): plain boxes with a bright frame. The frame says that
// a player can do something here, so nobody takes a door for a decoration: one color for "use it now", one for "locked".
// Without a frame, it is done. A door also has a seam and a bar. The box takes its second color with the work on it, and
// a door slides up. Looks: game/data/view/objects.json.
import { BoxGeometry, Color, Group, Mesh, MeshBasicMaterial } from "three";
import type { MeshLambertMaterial } from "three";
import { AUTO, objectKind, objectReady } from "@kit/sim";
import type { Level, ObjectState } from "@kit/sim";
import data from "@game/data/view/objects.json" with { type: "json" };
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { createMaterial } from "./materials.ts";
import { ObjectModel } from "./objectModel.ts";

interface Look {
  /** A model in place of the box (`objects/<name>`), and its turn in degrees (objectModel.ts). */
  readonly model?: string;
  readonly turn?: number;
  readonly color?: string;
  readonly doneColor?: string;
  /** With a model: the color of the state light until the object can be used or is done. Without it, the color `locked`. */
  readonly waitingColor?: string;
  readonly slides?: boolean;
  /** A long handle on the box. It swings to the other side and back with each press. */
  readonly lever?: boolean;
}

interface Shown {
  readonly mesh: Mesh<BoxGeometry, MeshLambertMaterial>;
  readonly frame: Mesh<BoxGeometry, MeshBasicMaterial>;
  readonly from: Color;
  readonly to: Color;
  /** The middle and the height of the closed box. A door slides by the height. */
  readonly y: number;
  readonly slide: number;
  readonly work: number;
  /** It opens by itself, so a player can never use it. */
  readonly auto: boolean;
  /** The handle, the work that it has shown, and the time since the last press. */
  readonly lever?: { readonly pivot: Group; readonly seconds: number; work: number; since: number };
  open: number;
}

const frames = (data as { readonly frame?: { readonly ready: string; readonly locked: string } }).frame ?? { ready: "#ffe14a", locked: "#ff4038" };
const READY = new Color(frames.ready);
const LOCKED = new Color(frames.locked);
/** An own `turn` for single objects of a level, by their id. */
const turns = (data as { readonly turns?: Readonly<Record<string, number>> }).turns ?? {};
/** The width of the bars of the frame, and how far they stand out of the box, in meters. */
const BAR = 0.07;
const OUT = 0.015;
/** The part of its own color that a box shows without light. */
const GLOW = 0.3;

/** The handle of a pump: how long it is, and how far it leans to each side (radians). */
const LEVER = { meters: 0.75, lean: 0.7 };

/** A handle that turns around the top of a box. It swings along the longer side. */
function leverOf([w, h, d]: readonly [number, number, number]): Group {
  const pivot = new Group();
  pivot.position.y = h / 2;
  if (w > d) pivot.rotation.y = Math.PI / 2;
  const part = (size: readonly [number, number, number], y: number, color: string) => {
    const mesh = new Mesh(new BoxGeometry(...size), createMaterial({ color, emissive: color, emissiveIntensity: GLOW }));
    mesh.position.y = y;
    mesh.castShadow = true;
    pivot.add(mesh);
  };
  part([0.06, LEVER.meters, 0.06], LEVER.meters / 2, "#b9bdc2");
  part([0.34, 0.09, 0.09], LEVER.meters, frames.ready);
  pivot.rotation.order = "YXZ";
  pivot.rotation.x = LEVER.lean;
  return pivot;
}

/** The 12 edges of a box. A door also gets a seam in the middle and a bar at the height of a hand, on both faces. */
function frameOf([w, h, d]: readonly [number, number, number], door: boolean): BoxGeometry {
  const bars: BoxGeometry[] = [];
  const bar = (size: readonly [number, number, number], x: number, y: number, z: number) => bars.push(new BoxGeometry(...size).translate(x, y, z) as BoxGeometry);
  const [x, y, z] = [w / 2 + OUT - BAR / 2, h / 2 + OUT - BAR / 2, d / 2 + OUT - BAR / 2];
  for (const a of [-1, 1]) {
    for (const b of [-1, 1]) {
      bar([w + OUT * 2, BAR, BAR], 0, a * y, b * z);
      bar([BAR, h + OUT * 2, BAR], a * x, 0, b * z);
      bar([BAR, BAR, d + OUT * 2], a * x, b * y, 0);
    }
  }
  if (door) {
    const wide = w > d;
    bar(wide ? [BAR, h, d + OUT * 2] : [w + OUT * 2, h, BAR], 0, 0, 0);
    bar(wide ? [w, BAR * 2, d + OUT * 2] : [w + OUT * 2, BAR * 2, d], 0, Math.min(0, 1.05 - h / 2), 0);
  }
  const merged = mergeGeometries(bars) as BoxGeometry;
  for (const one of bars) one.dispose();
  return merged;
}

export class ObjectsView {
  readonly group = new Group();
  private readonly shown: (Shown | ObjectModel)[];
  private readonly level: Level;

  constructor(level: Level, onError: (message: string) => void) {
    this.level = level;
    this.group.name = "objects";
    this.shown = (level.objects ?? []).map(({ id, kind, min, max }): Shown | ObjectModel => {
      const look = (data.kinds as Readonly<Record<string, Look | undefined>>)[kind];
      if (!look?.color) throw new Error(`The object kind "${kind}" has no color in view/objects.json.`);
      const { work = 0, accepts, pauseSeconds = 0.6 } = objectKind(kind);
      if (look.model) {
        const own = new ObjectModel({ id, min, max, model: look.model, turn: turns[id] ?? look.turn ?? 0, work, auto: accepts === AUTO, pauseSeconds, slideSeconds: data.slideSeconds, colors: { ready: READY, locked: look.waitingColor ? new Color(look.waitingColor) : LOCKED, done: look.doneColor ? new Color(look.doneColor) : undefined } }, onError);
        this.group.add(own.group);
        return own;
      }
      const size = [max[0] - min[0], max[1] - min[1], max[2] - min[2]] as const;
      const mesh = new Mesh(new BoxGeometry(...size), createMaterial({ color: look.color, emissive: look.color, emissiveIntensity: GLOW }));
      mesh.name = id;
      mesh.castShadow = mesh.receiveShadow = true;
      const y = (min[1] + max[1]) / 2;
      mesh.position.set((min[0] + max[0]) / 2, y, (min[2] + max[2]) / 2);
      const frame = new Mesh(frameOf(size, look.slides === true), new MeshBasicMaterial());
      mesh.add(frame);
      this.group.add(mesh);
      const pivot = look.lever ? leverOf(size) : undefined;
      if (pivot) mesh.add(pivot);
      return { mesh, frame, from: new Color(look.color), to: new Color(look.doneColor ?? look.color), y, slide: look.slides ? size[1] : 0, work, auto: accepts === AUTO, open: 0, ...(pivot ? { lever: { pivot, seconds: pauseSeconds, work: 0, since: Infinity } } : {}) };
    });
  }

  /** `states`: the newest snapshot. The own objects of a level come first in it (`levelObjects`). `shut`: the id of a done door that closes again (moments.ts). */
  update(seconds: number, states: readonly ObjectState[] | undefined, shut?: string): void {
    this.shown.forEach((one, index) => {
      const state = states?.[index];
      const ready = states !== undefined && objectReady(this.level, states, index);
      if (one instanceof ObjectModel) return one.update(seconds, state, ready, shut !== undefined && this.level.objects![index]!.id === shut);
      const part = state?.done ? 1 : one.work > 0 ? (state?.work ?? 0) / one.work : 0;
      const { material } = one.mesh;
      material.color.lerpColors(one.from, one.to, part);
      material.emissive.copy(material.color);
      // A machine that starts by itself needs no frame: nobody can use it. A door that opens by itself is locked until then.
      one.frame.visible = !state?.done && (!one.auto || one.slide > 0);
      one.frame.material.color.copy(!one.auto && ready ? READY : LOCKED);
      one.open = !state?.done ? 0 : shut !== undefined && this.level.objects![index]!.id === shut ? Math.max(0, one.open - seconds / data.slideSeconds) : Math.min(1, one.open + seconds / data.slideSeconds);
      one.mesh.position.y = one.y + one.slide * one.open;
      if (one.slide > 0) one.mesh.visible = one.open < 1;
      const { lever } = one;
      if (!lever) return;
      const now = state?.work ?? 0;
      if (now > lever.work) lever.since = 0;
      lever.work = now;
      lever.since += seconds;
      // One press is one stroke: to the other side and back.
      lever.pivot.rotation.x = LEVER.lean * Math.cos(Math.min(1, lever.since / lever.seconds) * Math.PI * 2);
    });
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const one of this.shown) {
      if (one instanceof ObjectModel) {
        one.dispose();
        continue;
      }
      const { mesh, frame } = one;
      for (const part of [mesh, frame]) part.geometry.dispose();
      mesh.material.dispose();
      frame.material.dispose();
      mesh.traverse((part) => {
        if (!(part instanceof Mesh) || part === mesh || part === frame) return;
        part.geometry.dispose();
        part.material.dispose();
      });
    }
  }
}
