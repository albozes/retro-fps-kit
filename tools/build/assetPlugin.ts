import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, extname, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import type { Plugin } from "vite";
import { PACK_EXTENSION, PACK_KINDS, pack } from "../../packages/client/src/pack/scramble.ts";
import type { PackKind } from "../../packages/client/src/pack/scramble.ts";
import settings from "./assets.json" with { type: "json" };
import { withCompressedGeometry } from "./glbGeometry.ts";
import { withWebpTextures } from "./glbTextures.ts";
import type { Ktx2Settings } from "./glbTextures.ts";
import { isUiPicture, webpPicture } from "./uiPictures.ts";
import { gameFolder, projectFolder } from "./gameFolder.ts";

const repoRoot = projectFolder;
const cacheDir = resolve(repoRoot, "node_modules/.cache/kit-assets");
const sha = (...parts: (string | Uint8Array)[]) => parts.reduce((hash, part) => hash.update(part), createHash("sha256")).digest("hex");

export interface AssetReport {
  /** Files that the public build left out. */
  withheld: string[];
  packed: number;
  sourceBytes: number;
  packedBytes: number;
  /** UI pictures that ship as WebP, and their bytes before and after. */
  pictures: number;
  pictureSourceBytes: number;
  pictureBytes: number;
  /** The base name of each pack file, with the path of its source. */
  names: Record<string, string>;
}

let encoderNote = false;
/** The GPU texture settings for a model file, or nothing for a model that keeps WebP textures. */
function ktx2For(origin: readonly string[]): Ktx2Settings | undefined {
  if (!origin.some((path) => settings.ktx2.folders.some((part) => path.includes(part)))) return undefined;
  const encoder = resolve(repoRoot, settings.ktx2.encoder);
  if (!existsSync(encoder)) {
    if (!encoderNote) console.warn("Note: the level textures ship as WebP. The texture encoder makes them need a third of the graphics memory, which helps phones. Make it once with tools/build/get_basisu.sh (needs cmake).");
    encoderNote = true;
    return undefined;
  }
  return { encoder, color: settings.ktx2.color, normal: settings.ktx2.normal };
}

/** A music track at the bit rate of the settings. The source file stays as it is. */
function smallerMusic(source: Buffer, fileName: string): Buffer {
  mkdirSync(cacheDir, { recursive: true });
  const from = resolve(cacheDir, `${process.pid}.in.mp3`);
  const to = resolve(cacheDir, `${process.pid}.out.mp3`);
  writeFileSync(from, source);
  try {
    execFileSync("ffmpeg", ["-v", "error", "-y", "-i", from, "-map", "0:a", "-codec:a", "libmp3lame", "-b:a", `${settings.music.kbps}k`, to]);
    const smaller = readFileSync(to);
    return smaller.length < source.length ? smaller : source;
  } catch (error) {
    throw new Error(`The build could not encode the music track "${fileName}". It needs ffmpeg on the PATH. ${String(error)}`);
  } finally {
    rmSync(from, { force: true });
    rmSync(to, { force: true });
  }
}

/** A UI picture as WebP, or `undefined` when the source ships. The work for a picture runs once (cache folder). */
async function smallerPicture(source: Buffer): Promise<Buffer | undefined> {
  const cached = resolve(cacheDir, `picture-${sha(JSON.stringify(settings.uiPictures), source)}`);
  if (existsSync(cached)) {
    const content = readFileSync(cached);
    return content.length > 0 ? content : undefined;
  }
  const webp = await webpPicture(source, settings.uiPictures);
  mkdirSync(cacheDir, { recursive: true });
  // An empty cache file: the source ships.
  const temporary = `${cached}.${process.pid}.tmp`;
  writeFileSync(temporary, webp ?? Buffer.alloc(0));
  renameSync(temporary, cached);
  return webp;
}

/** The content of a pack file for one game file. The work for a file runs once: the result stays in a cache folder. */
async function packedContent(source: Buffer, fileName: string, newName: string, music: boolean, ktx2: Ktx2Settings | undefined): Promise<Uint8Array> {
  const key = sha(JSON.stringify([settings.cacheVersion, settings.webp, settings.normalMap, settings.geometry, music && settings.music, settings.gzipMinGain, newName, ktx2 ? [ktx2.color, ktx2.normal] : 0]), source);
  const cached = resolve(cacheDir, key);
  if (existsSync(cached)) return readFileSync(cached);
  const extension = extname(fileName).slice(1).toLowerCase();
  const kind: PackKind = extension === "jpeg" ? "jpg" : (PACK_KINDS as readonly string[]).includes(extension) ? (extension as PackKind) : "bin";
  const content =
    extension === "glb"
      ? await withCompressedGeometry(await withWebpTextures(source, settings.webp, settings.normalMap, fileName, ktx2), settings.geometry, fileName)
      : music
        ? smallerMusic(source, fileName)
        : source;
  // Pictures and MP3 audio are compressed already. A model has geometry, which gzip makes much smaller.
  const zipped = kind === "bin" ? gzipSync(content, { level: 9 }) : undefined;
  const gzip = zipped !== undefined && zipped.length <= content.length * (1 - settings.gzipMinGain);
  const packed = pack(gzip ? zipped : content, { kind, gzip }, newName);
  mkdirSync(cacheDir, { recursive: true });
  // Two builds can run at the same time (browser test runs). A rename puts the whole file in place at once.
  const temporary = `${cached}.${process.pid}.tmp`;
  writeFileSync(temporary, packed);
  renameSync(temporary, cached);
  return packed;
}

/**
 * The asset step of the client build:
 * 1. The public build (`VITE_PUBLIC_BUILD=1`) leaves out the files of adventures that come later (`game/data/view/release.json`).
 * 2. Models, audio and textures ship as pack files (`src/pack/scramble.ts`), the model textures as WebP,
 *    the model geometry compressed.
 * 3. The PNG and JPG pictures of the UI ship as WebP (`uiPictures` in assets.json).
 * `lastAssetReport()` gives the numbers of the last build, for the release tool.
 */
// Vite loads its config file as a copy of its own, so a value in this module does not reach the release tool.
// A value on `globalThis` does.
const release = JSON.parse(readFileSync(resolve(gameFolder, "data/view/release.json"), "utf8")) as { withheld: { files: string[] } };
const REPORT_KEY = Symbol.for("kit.assetReport");
const shared = globalThis as { [REPORT_KEY]?: AssetReport };
export const lastAssetReport = (): AssetReport | undefined => shared[REPORT_KEY];

export function assetPlugin(): Plugin {
  return {
    name: "kit-assets",
    apply: "build",
    async generateBundle(_options, bundle) {
      const publicBuild = process.env["VITE_PUBLIC_BUILD"] === "1";
      const report: AssetReport = { withheld: [], packed: 0, sourceBytes: 0, packedBytes: 0, pictures: 0, pictureSourceBytes: 0, pictureBytes: 0, names: {} };
      shared[REPORT_KEY] = report;
      /** Old file name to new file name, for the addresses in the code. */
      const renamed = new Map<string, string>();
      for (const [key, file] of Object.entries(bundle)) {
        if (file.type !== "asset") continue;
        const origin = file.originalFileNames.map((name) => `/${name.replaceAll("\\", "/")}`);
        if (origin.length === 0) continue;
        if (publicBuild && origin.some((path) => release.withheld.files.some((part) => path.includes(part)))) {
          delete bundle[key];
          report.withheld.push(file.fileName);
          continue;
        }
        const source = typeof file.source === "string" ? Buffer.from(file.source) : Buffer.from(file.source);
        if (origin.some((path) => isUiPicture(path, settings.uiPictures))) {
          const webp = await smallerPicture(source);
          if (webp === undefined) continue;
          // The name of the source picture, and a hash of the WebP content: a new WebP gets a new name.
          const stem = basename(origin[0]!, extname(origin[0]!));
          const newName = `${file.fileName.slice(0, file.fileName.lastIndexOf("/") + 1)}${stem}-${sha(webp).slice(0, 10)}.webp`;
          renamed.set(file.fileName, newName);
          delete bundle[key];
          this.emitFile({ type: "asset", fileName: newName, source: webp });
          report.pictures += 1;
          report.pictureSourceBytes += source.length;
          report.pictureBytes += webp.length;
          continue;
        }
        if (!origin.some((path) => settings.packFolders.some((part) => path.includes(part)))) continue;
        // A name that tells nothing about the content.
        const newName = `${file.fileName.slice(0, file.fileName.lastIndexOf("/") + 1)}${sha(basename(file.fileName)).slice(0, 20)}${PACK_EXTENSION}`;
        const music = origin.some((path) => path.endsWith(".mp3") && settings.music.folders.some((part) => path.includes(part)));
        const packed = await packedContent(source, file.fileName, newName, music, file.fileName.endsWith(".glb") ? ktx2For(origin) : undefined);
        renamed.set(file.fileName, newName);
        report.names[basename(newName)] = origin[0]!;
        delete bundle[key];
        this.emitFile({ type: "asset", fileName: newName, source: packed });
        report.packed += 1;
        report.sourceBytes += source.length;
        report.packedBytes += packed.length;
      }
      // The game decodes the GPU texture files with the Basis transcoder of three (view/models.ts).
      {
        const basis = resolve(repoRoot, "node_modules/three/examples/jsm/libs/basis");
        for (const name of ["basis_transcoder.js", "basis_transcoder.wasm"]) this.emitFile({ type: "asset", fileName: `basis/${name}`, source: readFileSync(resolve(basis, name)) });
      }
      // The code holds the address of each file, with the base name of the old file.
      const names = [...renamed].map(([from, to]) => [basename(from), basename(to)] as const);
      const rewrite = (code: string) => names.reduce((text, [from, to]) => (text.includes(from) ? text.replaceAll(from, to) : text), code);
      for (const file of Object.values(bundle)) {
        if (file.type === "chunk") file.code = rewrite(file.code);
        else if (typeof file.source === "string" && /\.(js|css|html)$/.test(file.fileName)) file.source = rewrite(file.source);
      }
    },
  };
}
