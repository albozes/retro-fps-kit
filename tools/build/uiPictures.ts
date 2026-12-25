import sharp from "sharp";

/** The settings of the UI picture step (`uiPictures` in tools/build/assets.json). */
export interface UiPictureSettings {
  /** A part of the source path. Only pictures from there change. */
  readonly folder: string;
  /** Parts of source paths that ship as they are: data pictures (a height map) and tiles where each pixel counts. */
  readonly keep: readonly string[];
  readonly quality: number;
  readonly alphaQuality: number;
  readonly effort: number;
}

/** `true` for a PNG or JPG of the UI folder that is not on the keep list. A WebP source is final already. */
export function isUiPicture(path: string, settings: UiPictureSettings): boolean {
  return path.includes(settings.folder) && /\.(png|jpe?g)$/i.test(path) && !settings.keep.some((part) => path.includes(part));
}

/**
 * The picture as lossy WebP, with its alpha channel. Same size in pixels. `undefined` when the WebP is not smaller:
 * then the source ships.
 */
export async function webpPicture(source: Uint8Array, settings: UiPictureSettings): Promise<Buffer | undefined> {
  const webp = await sharp(source).webp({ quality: settings.quality, alphaQuality: settings.alphaQuality, effort: settings.effort, smartSubsample: true }).toBuffer();
  return webp.length < source.length ? webp : undefined;
}
