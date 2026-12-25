// The objects of a level that have no own model (`Level.objects`): plain boxes. A box takes its second color with the
// work on it, and a door slides up. Looks: game/data/view/objects.json.
import { BoxGeometry, Color, Group, Mesh } from "three";
import type { MeshLambertMaterial } from "three";
import { objectKind } from "@kit/sim";
import type { LevelObject, ObjectState } from "@kit/sim";
import data from "@game/data/view/objects.json" with { type: "json" };
import { createMaterial } from "./materials.ts";

interface Look {
  readonly color?: string;
  readonly doneColor?: string;
  readonly slides?: boolean;
}

interface Shown {
  readonly mesh: Mesh<BoxGeometry, MeshLambertMaterial>;
  readonly from: Color;
  readonly to: Color;
  /** The middle and the height of the closed box. A door slides by the height. */
  readonly y: number;
  readonly slide: number;
  readonly work: number;
  open: number;
}

export class ObjectsView {
  readonly group = new Group();
  private readonly shown: Shown[];

  constructor(objects: readonly LevelObject[]) {
    this.group.name = "objects";
    this.shown = objects.map(({ id, kind, min, max }) => {
      const look = (data.kinds as Readonly<Record<string, Look | undefined>>)[kind];
      if (!look?.color) throw new Error(`The object kind "${kind}" has no color in view/objects.json.`);
      const size = [max[0] - min[0], max[1] - min[1], max[2] - min[2]] as const;
      const mesh = new Mesh(new BoxGeometry(...size), createMaterial({ color: look.color }));
      mesh.name = id;
      mesh.castShadow = mesh.receiveShadow = true;
      const y = (min[1] + max[1]) / 2;
      mesh.position.set((min[0] + max[0]) / 2, y, (min[2] + max[2]) / 2);
      this.group.add(mesh);
      return { mesh, from: new Color(look.color), to: new Color(look.doneColor ?? look.color), y, slide: look.slides ? size[1] : 0, work: objectKind(kind).work ?? 0, open: 0 };
    });
  }

  /** `states`: the newest snapshot. The own objects of a level come first in it (`levelObjects`). */
  update(seconds: number, states: readonly ObjectState[] | undefined): void {
    this.shown.forEach((one, index) => {
      const state = states?.[index];
      const part = state?.done ? 1 : one.work > 0 ? (state?.work ?? 0) / one.work : 0;
      one.mesh.material.color.lerpColors(one.from, one.to, part);
      one.open = state?.done ? Math.min(1, one.open + seconds / data.slideSeconds) : 0;
      one.mesh.position.y = one.y + one.slide * one.open;
      if (one.slide > 0) one.mesh.visible = one.open < 1;
    });
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const { mesh } of this.shown) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
}
