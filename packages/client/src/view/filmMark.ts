// The roll of film of the mode Exclusive: a plain can on the floor (a placeholder shape), and a mark over the film
// that shows through walls.
import { CylinderGeometry, Mesh, MeshStandardMaterial, Vector3 } from "three";
import type { Camera, Object3D } from "three";
import type { Vec3, VersusState } from "@kit/sim";
import { byId } from "../ui/dom.ts";

const FLOOR_MARK_METERS = 0.6;
const HOLDER_MARK_METERS = 2.15;
const EDGE = 0.92;

const CAN_METERS_OVER_FLOOR = 0.3;

/** The can. It hangs over the given place of the floor. */
export function filmCan([x, y, z]: Vec3 = [0, 0, 0]): Mesh {
  const can = new Mesh(new CylinderGeometry(0.16, 0.16, 0.09, 20), new MeshStandardMaterial({ color: 0xdfa93a, emissive: 0x5a3c0a, roughness: 0.5 }));
  can.position.set(x, y + CAN_METERS_OVER_FLOOR, z);
  return can;
}

export class FilmMark {
  private readonly can = filmCan();
  private readonly mark = byId("film-mark");
  private readonly point = new Vector3();

  /** The mark in the world, for a headset (vr/worldMarks.ts). Undefined: no mark. */
  place: (Pick<Vector3, "x" | "y" | "z"> & { readonly text: string; readonly held: boolean }) | undefined;

  constructor(scene: { add(object: Object3D): void }) {
    this.can.visible = false;
    scene.add(this.can);
  }

  /** `holder`: the shown place of the player with the film. `own`: this player has it, so no mark is necessary. */
  update(film: VersusState["film"], holder: { readonly x: number; readonly y: number; readonly z: number } | undefined, own: boolean, camera: Camera, seconds: number): void {
    this.can.visible = film !== undefined && film.holder === undefined;
    this.mark.hidden = film === undefined || own;
    this.place = undefined;
    if (!film) return;
    const [x, y, z] = film.position;
    this.can.position.set(x, y + CAN_METERS_OVER_FLOOR, z);
    this.can.rotation.y += seconds * 1.5;
    if (own) return;
    if (holder) this.point.set(holder.x, holder.y + HOLDER_MARK_METERS, holder.z);
    else this.point.set(x, y + FLOOR_MARK_METERS, z);
    const { x: mx, y: my, z: mz } = this.point;
    this.place = { x: mx, y: my, z: mz, text: this.mark.textContent, held: film.holder !== undefined };
    this.mark.dataset.held = String(film.holder !== undefined);
    this.point.project(camera);
    // Behind the camera, the picture is turned around. The mark then goes to the edge of the correct side.
    const behind = this.point.z > 1;
    let [sx, sy] = behind ? [-this.point.x, -this.point.y] : [this.point.x, this.point.y];
    const reach = Math.max(Math.abs(sx), Math.abs(sy));
    if (behind || reach > EDGE) {
      const scale = EDGE / Math.max(reach, 1e-3);
      sx *= scale;
      sy *= scale;
    }
    this.mark.style.left = `${((sx + 1) / 2) * 100}%`;
    this.mark.style.top = `${((1 - sy) / 2) * 100}%`;
  }
}
