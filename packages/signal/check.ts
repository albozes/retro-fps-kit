/**
 * Tests a running room code service: `node packages/signal/check.ts <address> [origin]`.
 * Local: start `npm run try -w @kit/signal`, then use ws://127.0.0.1:8787/signal.
 * After the deploy: use the `wss://` address of `signalUrl` in game/data/view/network.json.
 */
import { WebSocket } from "ws";
import site from "@game/data/site.json" with { type: "json" };
import { CLOSE } from "./src/door.ts";

const [address, origin = new URL(site.url).origin] = process.argv.slice(2);
if (!address) throw new Error("Give the address of the service, for example ws://127.0.0.1:8787/signal.");

function open(query = "", from = origin) {
  const socket = new WebSocket(address + query, { headers: { Origin: from } });
  const got: Record<string, unknown>[] = [];
  const state = { socket, got, end: undefined as number | string | undefined };
  socket.on("message", (data) => got.push(JSON.parse(String(data)) as Record<string, unknown>));
  socket.on("close", (code) => (state.end ??= code));
  socket.on("error", (error) => (state.end ??= error.message));
  return state;
}

async function until<T>(what: string, read: () => T | undefined): Promise<T> {
  for (let i = 0; i < 100; i += 1) {
    const value = read();
    if (value !== undefined) {
      console.log(`ok: ${what}`);
      return value;
    }
    await new Promise((done) => setTimeout(done, 100));
  }
  console.error(`FAIL: ${what}`);
  process.exit(1);
}

const host = open();
const code = await until("the host gets a code", () => host.got[0]?.["code"] as string | undefined);
const guest = open(`?code=${code}`);
const id = await until("the host sees the guest", () => host.got[1]?.["from"] as string | undefined);
host.socket.send(JSON.stringify({ to: id, data: "hello" }));
await until("a message goes to the guest", () => (guest.got[0]?.["data"] === "hello" ? true : undefined));
guest.socket.send(JSON.stringify({ data: "hi" }));
await until("a message goes to the host", () => (host.got[2]?.["data"] === "hi" ? true : undefined));
const wrong = open("?code=ABCDE");
await until("a wrong code gets an answer", () => (wrong.end === CLOSE.noRoom ? true : undefined));
const foreign = open("", "https://example.com");
await until("another website is refused", () => (String(foreign.end).includes("403") ? true : undefined));
host.socket.close();
await until("the guest hears that the host left", () => (guest.end === CLOSE.hostLeft ? true : undefined));
process.exit(0);
