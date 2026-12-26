import { BoxGeometry, Group, Mesh } from "three";
import type { Material, Object3D } from "three";
import { getWeapon } from "@kit/sim";

/** Tells if a weapon id is a tool that is no weapon, for example a wrench. Without a model it does not look like a gun. */
export const isTool = (weapon: string): boolean => weapon !== "" && getWeapon(weapon).kind === "tool";

/** Size and middle of each box, in weapon model space: the fist is at the origin, y is up and -z is forward. */
const BOXES = [
  { size: [0.03, 0.27, 0.036], at: [0, 0.09, 0] },
  { size: [0.11, 0.05, 0.036], at: [0, 0.245, 0] },
  { size: [0.032, 0.055, 0.036], at: [-0.039, 0.295, 0] },
  { size: [0.032, 0.055, 0.036], at: [0.039, 0.295, 0] },
].map(({ size, at }) => ({ geometry: new BoxGeometry(...(size as [number, number, number])), at: at as [number, number, number] }));

/** A model as the hand holds it. A weapon points forward. A tool stands upright in the fist: its working end is up, and its lower side is to the front. */
export function heldModel(weapon: string, model: Object3D): Object3D {
  if (!isTool(weapon)) return model;
  model.rotation.x = Math.PI / 2;
  return new Group().add(model);
}

/** The stand-in of a tool without a model: a handle through the fist with an open jaw at its top. */
export function plainTool(material: Material): Group {
  const tool = new Group();
  for (const { geometry, at } of BOXES) {
    const mesh = new Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.position.set(...at);
    tool.add(mesh);
  }
  return tool;
}
