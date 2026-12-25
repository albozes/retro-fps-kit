// The compression of the match data of a room. It runs in one step (no streams of the browser): a stream needs several turns
// of the event loop, and a page that draws slowly then got 2 snapshots each second in place of 30 (measured 2026-12-24).
import { deflateSync, inflateSync, strFromU8, strToU8 } from "three/addons/libs/fflate.module.js";

/**
 * Longer texts go compressed. A message over about 3 KB needs more than one round trip (measured through the relay:
 * 50 ms, and 100 to 170 ms for 6 to 9 KB). A snapshot has 6 to 15 KB of text and 1.2 to 2.3 KB compressed.
 */
const PACK_FROM = 1000;

/** The room worker of the host calls this, not the page that draws. */
export function packText(text: string): string | Uint8Array<ArrayBuffer> {
  return text.length < PACK_FROM ? text : (deflateSync(strToU8(text), { level: 6 }) as Uint8Array<ArrayBuffer>);
}

export function unpackText(data: ArrayBuffer): string {
  return strFromU8(inflateSync(new Uint8Array(data)));
}
