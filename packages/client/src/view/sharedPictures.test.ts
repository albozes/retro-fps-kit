import { CompressedTexture, RGBA_S3TC_DXT5_Format, Texture } from "three";
import { expect, test } from "vitest";
import { sharePicture } from "./sharedPictures.ts";

function picture(...bytes: number[]): CompressedTexture {
  const texture = new CompressedTexture([{ data: new Uint8Array(bytes), width: 4, height: 4 } as never], 4, 4, RGBA_S3TC_DXT5_Format);
  sharePicture(texture);
  return texture;
}

test("equal pictures share one source, other pictures do not", () => {
  const a = picture(1, 2, 3);
  const b = picture(1, 2, 3);
  const c = picture(1, 2, 4);
  expect(b.source).toBe(a.source);
  expect(b.mipmaps).toBe(a.mipmaps);
  expect(c.source).not.toBe(a.source);
});

test("the wrap of each texture stays its own, and a plain texture does not change", () => {
  const a = picture(9, 9);
  a.wrapS = 1000;
  const b = picture(9, 9);
  expect(b.wrapS).not.toBe(a.wrapS);
  const plain = new Texture();
  const { source } = plain;
  sharePicture(plain);
  expect(plain.source).toBe(source);
});
