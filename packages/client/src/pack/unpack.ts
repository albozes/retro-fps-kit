// Reads the pack files of the built game (scramble.ts). `npm run dev` serves plain files, and this code passes them on.
import { ImageLoader } from "three";
import { PACK_EXTENSION, unpack } from "./scramble.ts";
import type { PackKind } from "./scramble.ts";
import { withRetry } from "./retry.ts";

const MIME: Record<PackKind, string> = {
  bin: "application/octet-stream",
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  mp3: "audio/mpeg",
};

const addressOf = (input: RequestInfo | URL) => (typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
const isPacked = (address: string) => address.split(/[?#]/)[0]!.endsWith(PACK_EXTENSION);

async function gunzip(data: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("This browser is too old for the game files (no DecompressionStream). Update the browser.");
  }
  return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
}

/** Makes the plain file of a pack file answer. */
async function unpackResponse(answer: Response, address: string): Promise<Response> {
  if (!answer.ok) return answer;
  const { kind, gzip, content } = unpack(new Uint8Array(await answer.arrayBuffer()), address.split(/[?#]/)[0]!);
  const body = gzip ? await gunzip(content) : content;
  return new Response(body, { status: 200, headers: { "Content-Type": MIME[kind], "Content-Length": String(body.byteLength) } });
}

let installed = false;

/**
 * Lets each loader of the game read pack files: the model loader and the audio code use `fetch`, and the texture
 * loader of Three.js uses its image loader. A request for another file is not changed.
 */
export function installPackReader(): void {
  if (installed) return;
  installed = true;
  const plainFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async (input, init) => {
    const address = addressOf(input);
    if (!isPacked(address)) return plainFetch(input, init);
    // Unpacking reads the whole body, so a connection that drops in the middle also loads again.
    return withRetry(async () => unpackResponse(await plainFetch(input, init), address));
  };

  const plainLoad = ImageLoader.prototype.load;
  ImageLoader.prototype.load = function (url, onLoad, onProgress, onError) {
    if (!isPacked(url)) return plainLoad.call(this, url, onLoad, onProgress, onError);
    const address = this.manager.resolveURL(this.path === undefined ? url : this.path + url);
    this.manager.itemStart(url);
    // The image element that this call gives stays empty. The texture loader uses the image of `onLoad`.
    const placeholder = document.createElement("img");
    let blobUrl: string | undefined;
    const done = () => {
      if (blobUrl) URL.revokeObjectURL(blobUrl);
      this.manager.itemEnd(url);
    };
    fetch(address)
      .then((answer) => {
        if (!answer.ok) throw new Error(`the server answered ${answer.status}`);
        return answer.blob();
      })
      .then((blob) => {
        blobUrl = URL.createObjectURL(blob);
        plainLoad.call(
          this,
          blobUrl,
          (image) => {
            done();
            onLoad?.(image);
          },
          onProgress,
          (error) => {
            done();
            this.manager.itemError(url);
            onError?.(error);
          },
        );
      })
      .catch((error: unknown) => {
        done();
        this.manager.itemError(url);
        if (onError) onError(error);
        else console.error(error);
      });
    return placeholder;
  };
}
