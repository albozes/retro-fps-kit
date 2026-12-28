import type { CompressedTexture, Texture } from "three";

/**
 * The parts of a level are separate files, and each file brings its own copy of the same wood, iron and stone picture.
 * Textures with an equal picture get one `source`. The renderer then keeps one copy on the graphics chip. It counts the
 * users of a source, so a released stage (terrainView.ts) removes the picture only when no other part shows it.
 * Only GPU texture files (KTX2) take part: their bytes are in memory, so the comparison is exact.
 */
const known = new Map<string, WeakRef<CompressedTexture>[]>();

/** Reads some bytes over the whole picture: enough to tell pictures apart, and `equal` compares all of them. All bytes of a level took more than a second. */
const SAMPLES = 2048;
function checksum(data: Uint8Array): number {
  let hash = 0x811c9dc5 ^ data.length;
  // An odd step, so it does not read the same byte of each block.
  const step = Math.floor(data.length / SAMPLES) | 1;
  for (let i = 0; i < data.length; i += step) hash = Math.imul(hash ^ data[i]!, 0x01000193);
  return hash >>> 0;
}

const bytesOf = (view: ArrayBufferView) => new Uint8Array(view.buffer, view.byteOffset, view.byteLength);

/** Compares four bytes at a time where the memory allows it. */
function same(one: Uint8Array, two: Uint8Array): boolean {
  let start = 0;
  if (one.byteOffset % 4 === 0 && two.byteOffset % 4 === 0) {
    const words = one.length >> 2;
    const [a, b] = [new Uint32Array(one.buffer, one.byteOffset, words), new Uint32Array(two.buffer, two.byteOffset, words)];
    for (let i = 0; i < words; i += 1) if (a[i] !== b[i]) return false;
    start = words * 4;
  }
  for (let i = start; i < one.length; i += 1) if (one[i] !== two[i]) return false;
  return true;
}

function equal(a: CompressedTexture, b: CompressedTexture): boolean {
  if (a.mipmaps.length !== b.mipmaps.length) return false;
  return a.mipmaps.every((level, index) => {
    const one = bytesOf(level.data as ArrayBufferView);
    const two = bytesOf(b.mipmaps[index]!.data as ArrayBufferView);
    return one.length === two.length && same(one, two);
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
