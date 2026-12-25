import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, request } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRequestHandler, resolveInside } from "./staticFiles.ts";

let folder: string;
let server: Server;

/** Sends the path without changes. `fetch` removes ".." before it sends. */
function get(path: string, method = "GET") {
  return new Promise<{ status: number; type: string; body: string }>((done, reject) => {
    const { port } = server.address() as AddressInfo;
    request({ host: "127.0.0.1", port, path, method }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (part: string) => (body += part));
      response.on("end", () =>
        done({ status: response.statusCode ?? 0, type: response.headers["content-type"] ?? "", body }),
      );
    })
      .on("error", reject)
      .end();
  });
}

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "kit-static-"));
  await mkdir(join(folder, "client/assets"), { recursive: true });
  await mkdir(join(folder, "client-private"));
  await writeFile(join(folder, "client/index.html"), "<p>page</p>");
  await writeFile(join(folder, "client/assets/a.js"), "let a;");
  await writeFile(join(folder, "secret.txt"), "secret");
  await writeFile(join(folder, "client-private/secret.txt"), "secret");
  const handle = createRequestHandler(join(folder, "client"));
  server = createServer((req, res) => void handle(req, res));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
});

afterAll(async () => {
  await new Promise((done) => server.close(done));
  await rm(folder, { recursive: true });
});

describe("static files", () => {
  it("serves the page and the assets with the correct type", async () => {
    expect(await get("/?x=1")).toMatchObject({ status: 200, type: "text/html; charset=utf-8", body: "<p>page</p>" });
    expect(await get("/assets/a.js")).toMatchObject({ status: 200, type: "text/javascript; charset=utf-8" });
  });

  it("gives 404 for a missing file and for a folder", async () => {
    expect((await get("/none.js")).status).toBe(404);
    expect((await get("/assets")).status).toBe(404);
  });

  it.each(["/../secret.txt", "/%2e%2e/secret.txt", "/..%2fsecret.txt", "/../client-private/secret.txt", "/%zz", "/%00"])(
    "refuses the path %s",
    async (path) => {
      const answer = await get(path);
      expect(answer.status).toBe(404);
      expect(answer.body).not.toContain("secret");
    },
  );

  it("refuses other methods", async () => {
    expect((await get("/", "POST")).status).toBe(405);
  });

  it("answers the health check", async () => {
    expect(JSON.parse((await get("/health")).body)).toEqual({ status: "ok" });
  });

  it("tells the user to build the client when the page is missing", async () => {
    const handle = createRequestHandler(join(folder, "empty"));
    const empty = createServer((req, res) => void handle(req, res));
    await new Promise<void>((done) => empty.listen(0, "127.0.0.1", done));
    const response = await fetch(`http://127.0.0.1:${(empty.address() as AddressInfo).port}/`);
    expect(response.status).toBe(503);
    expect(await response.text()).toContain("npm run build");
    await new Promise((done) => empty.close(done));
  });
});

describe("resolveInside", () => {
  it("gives the index file for the root path", () => {
    expect(resolveInside("/srv/client", "/")).toBe("/srv/client/index.html");
  });
});
