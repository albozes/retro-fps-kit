import { describe, expect, it } from "vitest";
import { RelayKeeper, emptyMemory, relayRules } from "./relay.ts";
import type { RelayMemory } from "./relay.ts";

const SECRETS = { TURN_KEY_ID: "key", TURN_KEY_API_TOKEN: "secret", ANALYTICS_TOKEN: "reader", ACCOUNT_ID: "account" };
const GIGABYTE = 1e9;

function desk(secrets: ConstructorParameters<typeof RelayKeeper>[0] = SECRETS) {
  const world = { now: Date.parse("2026-12-24T12:00:00Z"), total: 0, users: {} as Record<string, number>, fails: false, revoked: [] as string[], queries: [] as { from: string }[], memory: emptyMemory as RelayMemory };
  let count = 0;
  const keeper = new RelayKeeper(
    secrets,
    { read: async () => world.memory, write: async (memory) => void (world.memory = memory) },
    async (url, init) => {
      if (url.endsWith("/graphql")) {
        if (world.fails) return new Response("no", { status: 500 });
        world.queries.push((JSON.parse(String(init.body)) as { variables: { from: string } }).variables);
        const passes = Object.entries(world.users).map(([username, egressBytes]) => ({ dimensions: { username }, sum: { egressBytes } }));
        return Response.json({ data: { viewer: { accounts: [{ total: [{ sum: { egressBytes: world.total } }], passes }] } } });
      }
      if (url.endsWith("/revoke")) {
        world.revoked.push(url.split("/").at(-2)!);
        return new Response(null, { status: 204 });
      }
      count += 1;
      return Response.json({ iceServers: [{ urls: ["stun:x"] }, { urls: ["turn:x"], username: `user${count}`, credential: "c" }] }, { status: 201 });
    },
    () => world.now,
  );
  return { world, keeper };
}

describe("relay keeper", () => {
  it("stays closed without its secrets", async () => {
    expect(await desk({ ACCOUNT_ID: "account" }).keeper.pass()).toBeUndefined();
  });

  it("gives passes below the limit of the month", async () => {
    const { keeper, world } = desk();
    expect(await keeper.pass()).toHaveLength(2);
    expect(world.queries[0]).toMatchObject({ from: "2026-12-01" });
    expect(await keeper.busy()).toBe(true);
    world.now += relayRules.passSeconds * 1000 + 1;
    await keeper.check();
    expect(await keeper.busy()).toBe(false);
  });

  it("closes at the limit, cancels the open passes, and opens in the next month", async () => {
    const { keeper, world } = desk();
    await keeper.pass();
    await keeper.pass();
    world.total = relayRules.monthGigabytes * GIGABYTE;
    world.now += 120_000;
    expect(await keeper.check()).toBe(false);
    expect(world.revoked).toEqual(["user1", "user2"]);
    expect(await keeper.pass()).toBeUndefined();
    world.total = 0;
    world.now = Date.parse("2027-01-01T00:00:10Z");
    expect(await keeper.isOpen()).toBe(true);
  });

  it("cancels only the pass that moves far too much data", async () => {
    const { keeper, world } = desk();
    await keeper.pass();
    await keeper.pass();
    world.users = { user1: 30 * GIGABYTE, user2: GIGABYTE };
    world.now += 120_000;
    expect(await keeper.check()).toBe(true);
    expect(world.revoked).toEqual(["user1"]);
    expect(Object.keys(world.memory.passes)).toEqual(["user2"]);
  });

  it("gives no new passes when nobody can read the traffic, and does not cut running games", async () => {
    const { keeper, world } = desk();
    await keeper.pass();
    world.fails = true;
    world.now += relayRules.checkSeconds * 1000;
    expect(await keeper.pass()).toBeUndefined();
    expect(world.revoked).toEqual([]);
    expect(await keeper.busy()).toBe(true);
  });
});
