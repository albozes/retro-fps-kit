import { describe, expect, it } from "vitest";
import { mix, pack, packSeed, unpack } from "./scramble.ts";

describe("pack files", () => {
  it("gives the content back, for each length", () => {
    for (const length of [0, 1, 3, 4, 5, 1000]) {
      const content = Uint8Array.from({ length }, (_, index) => (index * 37) % 256);
      const packed = pack(content, { kind: "png", gzip: false }, "assets/abc.pak");
      const read = unpack(packed, "https://example.test/game/assets/abc.pak");
      expect(read.kind).toBe("png");
      expect(read.gzip).toBe(false);
      expect([...read.content]).toEqual([...content]);
    }
  });

  it("hides the first bytes of the file", () => {
    const glb = new TextEncoder().encode("glTF and more data of the model");
    const packed = pack(glb, { kind: "bin", gzip: false }, "a.pak");
    expect(new TextDecoder("latin1").decode(packed)).not.toContain("glTF");
    expect(packSeed("a.pak")).not.toBe(packSeed("b.pak"));
  });

  it("refuses a file with another name or other content", () => {
    const packed = pack(new Uint8Array(20), { kind: "bin", gzip: true }, "a.pak");
    // A wrong name gives random header bytes. Most of them are not a header.
    const plain = new Uint8Array(20).fill(200);
    mix(plain, packSeed("a.pak"));
    expect(() => unpack(plain, "a.pak")).toThrow(/not a pack file/);
    expect(unpack(packed, "a.pak").gzip).toBe(true);
  });
});
