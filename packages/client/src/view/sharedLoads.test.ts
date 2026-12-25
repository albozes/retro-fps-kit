import { describe, expect, it } from "vitest";
import { SharedLoads } from "./sharedLoads.ts";

/** A load that the test ends by hand. */
function manual() {
  const loads: { key: string; resolve: (value: { key: string }) => void; reject: (error: Error) => void }[] = [];
  const freed: string[] = [];
  const cache = new SharedLoads<{ key: string }>(
    (key) => new Promise((resolve, reject) => loads.push({ key, resolve, reject })),
    (value) => freed.push(value.key),
  );
  return { cache, loads, freed };
}

const tick = () => new Promise((done) => setTimeout(done, 0));

describe("SharedLoads", () => {
  it("loads a key once for all owners and gives each owner the same result", async () => {
    const { cache, loads } = manual();
    const a = cache.take("color");
    const b = cache.take("color");
    expect(loads).toHaveLength(1);
    loads[0]!.resolve({ key: "color" });
    expect(await a).toBe(await b);
    expect(cache.owners("color")).toBe(2);
  });

  it("frees the result only when the last owner drops it", async () => {
    const { cache, loads, freed } = manual();
    cache.take("color");
    cache.take("color");
    loads[0]!.resolve({ key: "color" });
    cache.drop("color");
    await tick();
    expect(freed).toEqual([]);
    cache.drop("color");
    await tick();
    expect(freed).toEqual(["color"]);
    expect(cache.owners("color")).toBe(0);
  });

  it("loads again after the result was freed", async () => {
    const { cache, loads } = manual();
    cache.take("color");
    loads[0]!.resolve({ key: "color" });
    cache.drop("color");
    cache.take("color");
    expect(loads).toHaveLength(2);
  });

  it("frees a result whose last owner dropped it during the load", async () => {
    const { cache, loads, freed } = manual();
    cache.take("normal");
    cache.drop("normal");
    expect(freed).toEqual([]);
    loads[0]!.resolve({ key: "normal" });
    await tick();
    expect(freed).toEqual(["normal"]);
  });

  it("keeps keys apart", () => {
    const { cache, loads } = manual();
    cache.take("color");
    cache.take("normal");
    expect(loads.map(({ key }) => key)).toEqual(["color", "normal"]);
  });

  it("starts the load again after a failed load and frees nothing", async () => {
    const { cache, loads, freed } = manual();
    const first = cache.take("color");
    loads[0]!.reject(new Error("no file"));
    await expect(first).rejects.toThrow("no file");
    cache.drop("color");
    await tick();
    cache.take("color");
    expect(loads).toHaveLength(2);
    expect(freed).toEqual([]);
  });

  it("fails loudly on a drop with no owner", () => {
    const { cache } = manual();
    expect(() => cache.drop("color")).toThrow("no owner");
  });
});
