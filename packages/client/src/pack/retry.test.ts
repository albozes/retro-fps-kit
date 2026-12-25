import { describe, expect, it } from "vitest";
import { withRetry } from "./retry.ts";

function sequence(...results: (number | Error)[]) {
  let calls = 0;
  const load = async () => {
    const result = results[calls++]!;
    if (result instanceof Error) throw result;
    return new Response(null, { status: result });
  };
  return { load, calls: () => calls };
}

const noWait = async () => {};

describe("withRetry", () => {
  it("loads again after a lost connection and a server error", async () => {
    const files = sequence(new TypeError("network"), 503, 200);
    expect((await withRetry(files.load, [1, 2], noWait)).status).toBe(200);
    expect(files.calls()).toBe(3);
  });

  it("does not load a missing file again", async () => {
    const files = sequence(404);
    expect((await withRetry(files.load, [1, 2], noWait)).status).toBe(404);
    expect(files.calls()).toBe(1);
  });

  it("gives the last error after the last try", async () => {
    const files = sequence(new TypeError("a"), new TypeError("b"), new TypeError("c"));
    await expect(withRetry(files.load, [1, 2], noWait)).rejects.toThrow("c");
  });
});
