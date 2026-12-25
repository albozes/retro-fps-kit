import type { ClientMessage, ServerMessage, Transport } from "@kit/sim";

/** Opens a WebSocket connection. Messages that are sent before the connection is open wait in a list. */
export function openWebSocket(url: string): Transport<ClientMessage, ServerMessage> {
  const socket = new WebSocket(url);
  const waiting: string[] = [];
  socket.addEventListener("open", () => {
    for (const text of waiting.splice(0)) socket.send(text);
  });
  return {
    send(message) {
      const text = JSON.stringify(message);
      if (socket.readyState === WebSocket.CONNECTING) waiting.push(text);
      else if (socket.readyState === WebSocket.OPEN) socket.send(text);
    },
    close: () => socket.close(),
    onMessage: (listener) =>
      socket.addEventListener("message", (event) => listener(JSON.parse(String(event.data)) as ServerMessage)),
    onClose: (listener) => socket.addEventListener("close", () => listener()),
  };
}
