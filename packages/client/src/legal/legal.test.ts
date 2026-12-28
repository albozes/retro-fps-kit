/// <reference types="node" />
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { boldParts, parseBlocks } from "./markdown.ts";

const root = resolve(import.meta.dirname, "../../../..");
const source = resolve(root, "packages/client/src");

/** All packages that a package of this repo needs at run time, direct or indirect. */
describe("legal texts", () => {
  it("keeps the render page of the cinema tool out of the game", () => {
    const users = readdirSync(source, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".ts") && file !== "cinema/page.ts" && !file.endsWith(".test.ts"))
      .filter((file) => /from "[./]*(cinema\/)?page\.ts"/.test(readFileSync(join(source, file), "utf8")));
    expect(users).toEqual([]);
    expect(readFileSync(join(source, "../vite.config.ts"), "utf8")).not.toContain("cinema.html");
  });

  // A new connection needs a line in the privacy policy of each game.
  it("opens only the known connections and stores only the settings and the best times", () => {
    const files = readdirSync(source, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
      .filter((file) => /\bfetch\(|new WebSocket\(|XMLHttpRequest|new RTCPeerConnection\(|sendBeacon|EventSource|localStorage\.|indexedDB|document\.cookie/.test(readFileSync(join(source, file), "utf8")))
      .map((file) => relative(source, join(source, file)))
      // vr/pagePicture.ts reads only the styles, fonts and pictures that the page itself loaded, so it needs no line.
      // The render page of the cinema tool (cinema.html) sends its pictures to that tool. The game build does not contain it.
      .filter((file) => file !== "cinema/page.ts")
      .sort();
    expect(files).toEqual(["audio/music.ts", "audio/sfx.ts", "net/peer.ts", "net/relay.ts", "net/signal.ts", "net/webSocketTransport.ts", "pack/unpack.ts", "records.ts", "settings.ts", "ui/update.ts", "vr/pagePicture.ts"]);
  });

  it("reads headings, line breaks and bold text", () => {
    expect(parseBlocks("# A\n\n**B**\nC\n")).toEqual([
      { level: 1, lines: ["A"] },
      { level: 0, lines: ["**B**", "C"] },
    ]);
    expect(boldParts("a **b** c")).toEqual(["a ", "b", " c"]);
  });
});
