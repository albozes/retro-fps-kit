import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import { hasOneInnerBuffer, readGlb, rebuildBin, writeGlb } from "./glb.ts";
import type { View } from "./glb.ts";

export interface WebpSettings {
  readonly quality: number;
  readonly alphaQuality: number;
  readonly effort: number;
}

/** The WebP settings of a normal map: near-lossless. `quality` 100 is lossless, a lower value allows a larger error. */
export interface NormalMapSettings {
  readonly nearLossless: boolean;
  readonly quality: number;
  readonly effort: number;
}

const WEBP = "EXT_texture_webp";
const BASISU = "KHR_texture_basisu";

/**
 * GPU texture files (KTX2, glTF extension KHR_texture_basisu). The graphics chip keeps them compressed, so a level
 * needs about a third of the graphics memory. `encoder` is the path of the `basisu` program.
 * `color` and `normal` are its options for a color texture and for a normal map.
 */
export interface Ktx2Settings {
  readonly encoder: string;
  readonly color: readonly string[];
  readonly normal: readonly string[];
}

const run = promisify(execFile);
/** The encoder programs that run at the same time. */
const ENCODERS = 6;
let running = 0;
const waiting: (() => void)[] = [];

async function toKtx2(source: Buffer, settings: Ktx2Settings, normal: boolean, name: string): Promise<Buffer> {
  if (!existsSync(settings.encoder)) throw new Error(`The texture encoder "${settings.encoder}" does not exist. Run tools/build/get_basisu.sh.`);
  if (running >= ENCODERS) await new Promise<void>((free) => waiting.push(free));
  running += 1;
  const folder = mkdtempSync(join(tmpdir(), "kit-ktx2-"));
  try {
    writeFileSync(join(folder, "t.png"), source);
    // `-no_multithreading`: many encoders run side by side, and the same input gives the same file.
    await run(settings.encoder, [...(normal ? settings.normal : settings.color), "-mipmap", "-no_multithreading", "-ktx2", "-output_path", folder, join(folder, "t.png")]);
    return readFileSync(join(folder, "t.ktx2"));
  } catch (error) {
    throw new Error(`The texture encoder failed on a texture of "${name}". ${String(error)}`);
  } finally {
    rmSync(folder, { recursive: true, force: true });
    running -= 1;
    waiting.shift()?.();
  }
}

/**
 * Gives a copy of a GLB file with its PNG and JPEG textures as WebP (glTF extension EXT_texture_webp), or with its
 * PNG textures as GPU texture files when `ktx2` is given (a JPEG becomes WebP then too).
 * A normal map is near-lossless: the usual lossy WebP shows as wrong light. A texture that does not get smaller
 * stays as it is.
 */
export async function withWebpTextures(glb: Buffer, settings: WebpSettings, normalMap: NormalMapSettings, name: string, ktx2?: Ktx2Settings): Promise<Buffer> {
  const { gltf, bin } = readGlb(glb, name);
  const images = gltf.images ?? [];
  const views = gltf.bufferViews ?? [];
  if (images.length === 0) return glb;
  if (!hasOneInnerBuffer(gltf)) throw new Error(`"${name}": the build expects one buffer inside the file.`);
  const dataOf = (view: View) => bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength);

  const normalImages = new Set<number>();
  for (const material of gltf.materials ?? []) {
    const texture = material.normalTexture && gltf.textures?.[material.normalTexture.index];
    const image = texture?.extensions?.[WEBP]?.source ?? texture?.source;
    if (image !== undefined) normalImages.add(image);
  }

  /** The new data of a buffer view, by its index. */
  const replaced = new Map<number, Buffer>();
  /** The new format of an image, by its index. With `ktx2`, a JPEG still becomes WebP, so one file can have both. */
  const converted = new Map<number, typeof BASISU | typeof WEBP>();
  await Promise.all(
    images.map(async (image, index) => {
      if (image.bufferView === undefined || (image.mimeType !== "image/png" && image.mimeType !== "image/jpeg")) return;
      const source = dataOf(views[image.bufferView]!);
      if (ktx2 && image.mimeType === "image/png") {
        replaced.set(image.bufferView, await toKtx2(Buffer.from(source), ktx2, normalImages.has(index), name));
        converted.set(index, BASISU);
        return;
      }
      const webp = await sharp(source)
        .webp(normalImages.has(index) ? normalMap : settings)
        .toBuffer();
      if (webp.length >= source.length) return;
      replaced.set(image.bufferView, webp);
      converted.set(index, WEBP);
    }),
  );
  if (converted.size === 0) return glb;

  for (const [index, format] of converted) images[index]!.mimeType = format === BASISU ? "image/ktx2" : "image/webp";
  for (const texture of gltf.textures ?? []) {
    if (texture.source === undefined) continue;
    const format = converted.get(texture.source);
    if (!format) continue;
    texture.extensions = { ...texture.extensions, [format]: { source: texture.source } };
    delete texture.source;
  }
  gltf.extensionsUsed = [...new Set([...(gltf.extensionsUsed ?? []), ...converted.values()])];
  // The file has no PNG to fall back to, so a loader must know the extension.
  gltf.extensionsRequired = [...new Set([...(gltf.extensionsRequired ?? []), ...converted.values()])];

  const newBin = rebuildBin(gltf, bin, replaced, (view, _index, byteOffset, byteLength) => {
    view.byteOffset = byteOffset;
    view.byteLength = byteLength;
  });
  return writeGlb(gltf, newBin);
}
