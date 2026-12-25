import type { CompressedTexture, Texture } from "three";

/**
 * The parts of a level are separate files, and each file brings its own copy of the same wood, iron and stone picture.
 * Textures with an equal picture get one `source`. The renderer then keeps one copy on the graphics chip. It counts the
 * users of a source, so a released stage (terrainView.ts) removes the picture only when no other part shows it.
 * Only GPU texture files (KTX2) take part: their bytes are in memory, so the comparison is exact.
 */
const known = new Map<string, WeakRef<CompressedTexture>[]>();

function checksum(data: Uint8Array): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < data.length; i += 1) hash = Math.imul(hash ^ data[i]!, 0x01000193);
  return hash >>> 0;
}

const bytesOf = (view: ArrayBufferView) => new Uint8Array(view.buffer, view.byteOffset, view.byteLength);

function equal(a: CompressedTexture, b: CompressedTexture): boolean {
  if (a.mipmaps.length !== b.mipmaps.length) return false;
  return a.mipmaps.every((level, index) => {
    const one = bytesOf(level.data as ArrayBufferView);
    const two = bytesOf(b.mipmaps[index]!.data as ArrayBufferView);
    return one.length === two.length && one.every((value, i) => value === two[i]);
  });
}

/** Gives the texture the picture of an equal texture from before. Its own filters, wrap and color space stay. */
export function sharePicture(texture: Texture): void {
  const packed = texture as CompressedTexture;
  const first = packed.isCompressedTexture ? packed.mipmaps?.[0] : undefined;
  if (!first?.data) return;
  const key = `${packed.format} ${first.width}x${first.height} ${checksum(bytesOf(first.data as ArrayBufferView))}`;
  const alive = (known.get(key) ?? []).filter((entry) => entry.deref() !== undefined);
  const owner = alive.map((entry) => entry.deref()!).find((other) => other === packed || equal(other, packed));
  if (owner && owner !== packed) {
    packed.source = owner.source;
    packed.mipmaps = owner.mipmaps;
  }
  // Each user stays in the list: the first owner can go while the others still show the picture.
  if (owner !== packed) alive.push(new WeakRef(packed));
  known.set(key, alive);
}
