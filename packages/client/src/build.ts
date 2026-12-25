import release from "@game/data/view/release.json" with { type: "json" };

/**
 * `true` in the build for the public web host (`npm run release`, folder `release/public`). That build has no files
 * of the adventures that come later (`game/data/view/release.json`), so the game must not open them.
 */
export const PUBLIC_BUILD = import.meta.env.VITE_PUBLIC_BUILD === "1";

/** `true` in both release folders (public and test): a static web host serves them, and it has no game server. */
export const RELEASE_BUILD = import.meta.env.VITE_PUBLIC_BUILD !== undefined;

/** `true` for a level that this build has no files for. */
export const levelWithheld = (id: string) => PUBLIC_BUILD && (release.withheld.levels as readonly string[]).includes(id);
