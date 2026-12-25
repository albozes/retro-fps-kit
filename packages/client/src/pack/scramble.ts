// The format of a pack file (`.pak`): models, textures and audio of the built game.
// A pack file is the game file with a 2-byte header, all of it mixed with a stream of numbers from the file name.
// Purpose: a visitor of the web page sees no model, picture or sound file to save. It is not a secret:
// this code is in the page. The build writes pack files (tools/build/assetPlugin.ts), the page reads them (unpack.ts).

/** The file kinds. The page needs the kind of a picture to show it. */
export const PACK_KINDS = ["bin", "jpg", "png", "webp", "mp3"] as const;
export type PackKind = (typeof PACK_KINDS)[number];

export const PACK_EXTENSION = ".pak";
const HEADER_BYTES = 2;
const FLAG_GZIP = 1;

export interface PackHeader {
  readonly kind: PackKind;
  /** The content is gzip data. */
  readonly gzip: boolean;
}

/** The start number of the mix stream: a hash (FNV-1a) of the file name without folders. */
export function packSeed(fileName: string): number {
  const name = fileName.slice(fileName.lastIndexOf("/") + 1);
  let hash = 0x811c9dc5;
  for (let index = 0; index < name.length; index += 1) {
    hash ^= name.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0 || 1;
}

/** Mixes `bytes` in place with the stream of `seed` (xorshift32). The same call again gives the first bytes back. */
export function mix(bytes: Uint8Array, seed: number): void {
  let state = seed >>> 0 || 1;
  for (let index = 0; index < bytes.length; index += 1) {
    if (index % 4 === 0) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      state >>>= 0;
    }
    bytes[index]! ^= (state >>> ((index % 4) * 8)) & 0xff;
  }
}

/** Makes the bytes of a pack file. `content` is the game file, or its gzip data when `header.gzip` is set. */
export function pack(content: Uint8Array, header: PackHeader, fileName: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(HEADER_BYTES + content.length);
  out[0] = header.gzip ? FLAG_GZIP : 0;
  out[1] = PACK_KINDS.indexOf(header.kind);
  out.set(content, HEADER_BYTES);
  mix(out, packSeed(fileName));
  return out;
}

/** Reads a pack file. It changes `bytes`. `content` is a view into `bytes`. */
export function unpack(bytes: Uint8Array<ArrayBuffer>, fileName: string): PackHeader & { readonly content: Uint8Array<ArrayBuffer> } {
  mix(bytes, packSeed(fileName));
  const kind = PACK_KINDS[bytes[1] ?? -1];
  if (bytes.length < HEADER_BYTES || kind === undefined || bytes[0]! > FLAG_GZIP) {
    throw new Error(`The file "${fileName}" is not a pack file of this game version.`);
  }
  return { kind, gzip: bytes[0] === FLAG_GZIP, content: bytes.subarray(HEADER_BYTES) };
}
