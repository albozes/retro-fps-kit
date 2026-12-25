// The art, the sounds and the legal texts of this game. The engine asks for a file by its name in these lists.
// The build reads the folders here (`import.meta.glob`), so a new file in a folder needs no code.

/** The files with their path below `folder` as the name. */
function below<T>(folder: string, files: Record<string, T>): Readonly<Record<string, T>> {
  return Object.fromEntries(Object.entries(files).map(([path, file]) => [path.slice(path.indexOf(folder) + folder.length), file]));
}

/** The models (`.glb`), for example `characters/figure.glb`. */
export const models = below("/assets/models/", import.meta.glob<string>("../assets/models/**/*.glb", { query: "?url", import: "default", eager: true }));

/** The textures that the data files name, by their path below `assets/textures`. */
export const textures = below("/assets/textures/", import.meta.glob<string>("../assets/textures/**/*.{jpg,png}", { query: "?url", import: "default", eager: true }));

/** Pictures for fire, for dirt on the ground and for the walls of a grey level. Without them, floors and walls stay plain. */
export const fireSheet: string | undefined = undefined;
export const dirtStrips: string | undefined = undefined;
export const floorBits: string | undefined = undefined;
export const floorBitsCells: { readonly cells: readonly { readonly u0: number; readonly v0: number; readonly u1: number; readonly v1: number; readonly aspect: number }[] } = { cells: [] };
export const greyWall: string | undefined = undefined;

/** The pictures of the menus: `loading/<mission>-<n>.webp`, `briefing/<mission>.webp`, `portraits/<character>.webp`. */
export const pictures = below("/assets/ui/", import.meta.glob<string>("../assets/ui/**/*.{jpg,png,webp}", { query: "?url", import: "default", eager: true }));

/** The music. The file name gives the group: `menu-1.mp3`, or the id of a mission. */
export const music = below("/assets/music/", import.meta.glob<string>("../assets/music/*.mp3", { query: "?url", import: "default", eager: true }));

/** The sounds. A file name is `<thing>-<event>-<n>`. The number gives the takes. */
export const sounds = below("/assets/sounds/", import.meta.glob<string>("../assets/sounds/**/*.mp3", { query: "?url", import: "default", eager: true }));
type SoundLoops = { readonly loops: Readonly<Record<string, { start: number; seconds: number }>> };
export const soundLoops: SoundLoops = Object.values(import.meta.glob<SoundLoops>("../assets/sounds/loops.json", { import: "default", eager: true }))[0] ?? { loops: {} };

/** The film scenes that play when a mission starts. */
export const arrivalScenes: Readonly<Record<string, unknown>> = {};

/** The texts of the legal panel. */
export { default as aiNotice } from "../legal/ai.md?raw";
export { default as imprint } from "../legal/imprint.md?raw";
export { default as privacy } from "../legal/privacy.md?raw";
