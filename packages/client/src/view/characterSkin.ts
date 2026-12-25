import { textureUrl } from "../gameFiles.ts";
import { Group, Mesh, SRGBColorSpace, TextureLoader } from "three";
import type { MeshLambertMaterial, Texture } from "three";
import { clone } from "three/addons/utils/SkeletonUtils.js";
import { useModelTexture } from "./materials.ts";
import { copyMaterial } from "./materials.ts";
import type { Model } from "./models.ts";


/** Loads the texture of a character skin. The path is below `art/textures`. */
export async function loadCharacterSkin(path: string): Promise<Texture> {
  const texture = await new TextureLoader().loadAsync(textureUrl(path));
  // glTF textures do not flip. The skin texture uses the UV layout of the model.
  texture.flipY = false;
  texture.colorSpace = SRGBColorSpace;
  useModelTexture(texture);
  return texture;
}

/**
 * Gives a copy of a character model with a different texture. The geometry and the clips stay shared.
 * The copy keeps the skeleton links of the skinned meshes (a plain `clone` loses them).
 */
export function withCharacterSkin(model: Model, texture: Texture): Model {
  const scene = clone(model.scene) as Group;
  scene.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const reskin = (material: MeshLambertMaterial) => copyMaterial(material, { map: texture });
    object.material = Array.isArray(object.material) ? object.material.map(reskin) : reskin(object.material);
  });
  return { scene, animations: model.animations };
}
