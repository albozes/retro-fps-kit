// The relay of the public game (packages/signal/src/relay.ts): it hides the internet address of a player from the others.
// Each side protects itself: a player with a pass sends all data through the relay, also when the other side does not.
import { RELEASE_BUILD } from "../build.ts";
import network from "@game/data/view/network.json" with { type: "json" };

export type RelayPass = readonly RTCIceServer[];

/** The relay address next to the room code service. The local network has no relay. */
const address = RELEASE_BUILD && network.signalUrl !== "" ? network.signalUrl.replace(/^ws/, "http").replace(/\/signal$/, "/relay") : undefined;

async function ask(method: "GET" | "POST"): Promise<Record<string, unknown> | undefined> {
  if (address === undefined) return undefined;
  try {
    const answer = await fetch(address, { method, signal: AbortSignal.timeout(network.relaySeconds * 1000) });
    return answer.ok ? ((await answer.json()) as Record<string, unknown>) : undefined;
  } catch (error) {
    console.warn("The relay does not answer.", error);
    return undefined;
  }
}

/** Tells if the relay works now. The menu then says that the address stays hidden. Without it, the players connect directly. */
export async function relayOpen(): Promise<boolean> {
  return (await ask("GET"))?.["open"] === true;
}

/** A pass for one player. Undefined: no pass. A player who read that the address stays hidden must not connect then. */
export async function relayPass(): Promise<RelayPass | undefined> {
  return (await ask("POST"))?.["iceServers"] as RelayPass | undefined;
}
