// One direct connection between two browsers (WebRTC). In one local network, the data stays in that network.
import network from "@game/data/view/network.json" with { type: "json" };
import { unpackText } from "./packText.ts";
import type { RelayPass } from "./relay.ts";

export interface Peer {
  /** Takes a message of the other side that came through the code service. */
  signal(data: unknown): void;
  /** Text, or a text that `packText` made small. */
  send(message: string | Uint8Array<ArrayBuffer>): void;
  close(): void;
}

export interface PeerListener {
  /** Send this through the code service to the other side. */
  onSignal(data: unknown): void;
  onOpen(): void;
  onMessage(text: string): void;
  /** The connection ended or never started. It comes one time, and not after `close`. */
  onEnd(): void;
}

/** A receiver that does not read must not fill the memory of the host. */
const MAX_BUFFERED_BYTES = 1_000_000;

/** A short gap in a wireless network heals. A closed browser or a lost network does not. */
const LOST_MILLISECONDS = 5000;

/** `offers`: this side starts (the host). The channel keeps the order and loses nothing, like a WebSocket.
 * With a relay pass, this side gives only the address of the relay to the other side. */
export function openPeer(offers: boolean, listener: PeerListener, pass?: RelayPass): Peer {
  const connection = new RTCPeerConnection(pass ? { iceServers: [...pass], iceTransportPolicy: "relay" } : { iceServers: [{ urls: network.iceServers }] });
  // Both sides open the same channel (`negotiated`), so no side waits for the other one.
  const channel = connection.createDataChannel("game", { negotiated: true, id: 0 });
  channel.binaryType = "arraybuffer";
  /** Candidates that came before the description of the other side. */
  const early: RTCIceCandidateInit[] = [];
  let ended = false;
  let lost: ReturnType<typeof setTimeout> | undefined;
  let queue = Promise.resolve();

  function stop(tell: boolean): void {
    if (ended) return;
    ended = true;
    clearTimeout(lost);
    window.removeEventListener("pagehide", leavePage);
    channel.close();
    connection.close();
    if (tell) listener.onEnd();
  }
  // A closed tab says goodbye, so its place in the room is free at once.
  function leavePage(): void {
    stop(true);
  }
  window.addEventListener("pagehide", leavePage);
  const run = (task: () => Promise<void>) => {
    queue = queue.then(async () => {
      if (!ended) await task();
    }).catch((error: unknown) => {
      if (ended) return;
      console.warn("The direct connection failed.", error);
      stop(true);
    });
  };

  connection.addEventListener("icecandidate", ({ candidate }) => {
    if (candidate) listener.onSignal({ candidate: candidate.toJSON() });
  });
  connection.addEventListener("connectionstatechange", () => {
    clearTimeout(lost);
    if (connection.connectionState === "disconnected") lost = setTimeout(() => stop(true), LOST_MILLISECONDS);
    if (connection.connectionState === "failed" || connection.connectionState === "closed") stop(true);
  });
  channel.addEventListener("open", () => !ended && listener.onOpen());
  channel.addEventListener("message", ({ data }: MessageEvent<string | ArrayBuffer>) => {
    if (ended) return;
    if (typeof data === "string") return listener.onMessage(data);
    // Only the host compresses. A host unpacks nothing from a guest: a tiny message could become a huge text.
    if (offers) return stop(true);
    let text: string;
    try {
      text = unpackText(data);
    } catch (error) {
      console.error("A message of the host is broken.", error);
      return stop(true);
    }
    listener.onMessage(text);
  });
  channel.addEventListener("close", () => stop(true));
  if (offers) {
    run(async () => {
      await connection.setLocalDescription(await connection.createOffer());
      listener.onSignal({ description: connection.localDescription });
    });
  }
  return {
    signal(data) {
      const { description, candidate } = data as { description?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit };
      run(async () => {
        if (description) {
          await connection.setRemoteDescription(description);
          for (const item of early.splice(0)) await connection.addIceCandidate(item);
          if (!offers) {
            await connection.setLocalDescription(await connection.createAnswer());
            listener.onSignal({ description: connection.localDescription });
          }
        } else if (candidate) {
          if (connection.remoteDescription) await connection.addIceCandidate(candidate);
          else early.push(candidate);
        }
      });
    },
    send(message) {
      if (ended || channel.readyState !== "open") return;
      if (channel.bufferedAmount > MAX_BUFFERED_BYTES) return stop(true);
      try {
        if (typeof message === "string") channel.send(message);
        else channel.send(message);
      } catch (error) {
        // The other side went away in this moment.
        console.warn("The connection ended while sending.", error);
        stop(true);
      }
    },
    close: () => stop(false),
  };
}
