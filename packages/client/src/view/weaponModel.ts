import { textureUrl } from "../gameFiles.ts";
import { Color, Mesh, SRGBColorSpace, TextureLoader, Vector3 } from "three";
import type { MeshLambertMaterial, Object3D, Texture } from "three";
import { getCharacter, getWeapon } from "@kit/sim";
import look from "@game/data/view/look.json" with { type: "json" };
import { useModelTexture } from "./materials.ts";
import { copyMaterial } from "./materials.ts";
import { loadModel } from "./models.ts";
import type { Model } from "./models.ts";


/**
 * A weapon model with its points, in model space: x right, y up, -z forward (the muzzle direction).
 * The origin is the right-hand grip. See `tools/blender/prep_weapon.py`.
 */
export interface WeaponModel {
  /** The weapon id, with `:<skin>` for a texture variant and `~<group>` for the tint of an enemy group. */
  readonly key: string;
  readonly model: Model;
  readonly muzzle: Vector3;
  readonly leftGrip: Vector3;
}

/**
 * Gives the model of a weapon for a character (the character can carry a skin of it).
 * `null`: the weapon has no model and shows the placeholder. `undefined`: the model loads or did not load.
 */
export type WeaponModels = (weapon: string, character: string) => WeaponModel | null | undefined;

export function modelPoint(model: Model, name: string, file: string): Vector3 {
  const node = model.scene.getObjectByName(name);
  if (!node) throw new Error(`The weapon model "${file}" has no point "${name}". Export it again with tools/blender/prep_weapon.py.`);
  model.scene.updateWorldMatrix(true, true);
  return node.getWorldPosition(new Vector3());
}

export function toWeaponModel(key: string, model: Model, file: string): WeaponModel {
  return { key, model, muzzle: modelPoint(model, "muzzle", file), leftGrip: modelPoint(model, "grip_l", file) };
}

/** Loads the texture of a skin. The path is below `art/textures`. */
export async function loadSkinTexture(path: string): Promise<Texture> {
  const texture = await new TextureLoader().loadAsync(textureUrl(path));
  // glTF textures do not flip. The skin texture uses the UV layout of the model.
  texture.flipY = false;
  texture.colorSpace = SRGBColorSpace;
  useModelTexture(texture);
  return texture;
}

/** The part of a weapon model that flies away with the shot (harpoon, rocket tip), as `split_load` in prep_weapon.py names it. */
const LOAD = "load";

/** The loaded part shows until the shot, and again from the middle of the reload, when the gun is low. */
export function showLoad(weapon: Object3D, reloadShare: number): void {
  const load = weapon.getObjectByName(LOAD);
  if (load) load.visible = reloadShare < 0.5;
}

/** A copy of the loaded part with its origin at the muzzle, for the flight. */
export function flyingLoad({ model, muzzle }: WeaponModel): Object3D | undefined {
  const load = model.scene.getObjectByName(LOAD)?.clone();
  load?.position.sub(muzzle);
  return load;
}

const tints: { readonly groups: readonly { readonly name: string; readonly characters: readonly string[]; readonly color: string }[]; readonly share: object } = look.weaponTints;

/** The look of a weapon in the hands of a character: its paint (main characters) or the tint of its group (enemies). */
export function weaponLook(weapon: string, character: string, wantedSkin = getCharacter(character).weaponSkin): { key: string; skin?: string; tint?: Color } {
  if (wantedSkin !== undefined && getWeapon(weapon).skins?.[wantedSkin] !== undefined) return { key: `${weapon}:${wantedSkin}`, skin: wantedSkin };
  const group = tints.groups.find(({ characters }) => characters.some((start) => character.startsWith(start)));
  if (!group) return { key: weapon };
  const shares: Readonly<Record<string, number | undefined>> = tints.share as Record<string, number>;
  return { key: `${weapon}~${group.name}`, tint: new Color("#ffffff").lerp(new Color(group.color), shares[weapon] ?? 1) };
}

/** Loads the model of a weapon with its look. */
export async function loadWeaponModel(weapon: string, { key, skin, tint }: ReturnType<typeof weaponLook>): Promise<WeaponModel> {
  const { model: name, skins } = getWeapon(weapon);
  if (name === undefined) throw new Error(`The weapon "${weapon}" has no model.`);
  const [model, map] = await Promise.all([loadModel(name), skin === undefined ? undefined : loadSkinTexture(skins![skin]!)]);
  return toWeaponModel(key, map || tint ? withLook(model, map, tint) : model, name);
}

/** Gives a copy of a model with a different texture, or with a tint on its own texture. The geometry stays shared. */
export function withLook(model: Model, texture?: Texture, tint?: Color): Model {
  const scene = model.scene.clone();
  scene.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const reskin = (material: MeshLambertMaterial) => copyMaterial(material, { ...(texture ? { map: texture } : {}), ...(tint ? { color: material.color.clone().multiply(tint) } : {}) });
    object.material = Array.isArray(object.material) ? object.material.map(reskin) : reskin(object.material);
  });
  return { scene, animations: model.animations };
}
