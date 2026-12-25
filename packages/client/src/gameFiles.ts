// The files of the game by name (game/data/files.ts). An unknown name is an error, not a blank picture.
import { pictures, textures } from "@game/data/files.ts";

/** The URL of a texture. The name is the path below `art/textures`. */
export function textureUrl(name: string): string {
  const url = textures[name];
  if (!url) throw new Error(`The texture "${name}" is not in the list "textures" of game/data/files.ts.`);
  return url;
}

/** The URL of a menu picture. The name is the path below `game/assets/ui`. */
export function pictureUrl(name: string): string {
  const url = pictures[name];
  if (!url) throw new Error(`The picture "${name}" is not in the list "pictures" of game/data/files.ts.`);
  return url;
}
