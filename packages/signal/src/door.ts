// The door of a room: it introduces the browser of the host to the browsers of the guests. It never sees the match.
// The Cloudflare Worker (`worker.ts`) and the Node server (`packages/server/src/signalSocket.ts`) use this one file.

/** Letters and digits that nobody mixes up: no 0 and O, no 1, I and L, no U (fewer words by accident). */
export const CODE_LETTERS = "ABCDEFGHJKMNPQRSTVWXYZ23456789";
export const CODE_LENGTH = 5;
export const MAX_MESSAGE = 16_384;
/** Guests at the door at the same time. The room itself has fewer places. */
const MAX_GUESTS = 8;
/** One introduction needs about 30 messages. */
const MAX_GUEST_MESSAGES = 200;

/** Close codes of the socket. */
export const CLOSE = { noRoom: 4404, taken: 4409, full: 4429, bad: 4400, hostLeft: 4410 } as const;

export type DoorRole = { readonly role: "host" } | { readonly role: "guest"; readonly id: string };

export interface DoorSocket {
  send(text: string): void;
  close(code: number, reason: string): void;
}

/** What the host gets. */
export type ToHost =
  | { readonly type: "open"; readonly code: string; /** The address of the game for other devices in the local network. */ readonly site?: string }
  | { readonly type: "guest"; readonly from: string }
  | { readonly type: "signal"; readonly from: string; readonly data: unknown }
  | { readonly type: "gone"; readonly from: string };
/** What a guest gets. */
export type ToGuest = { readonly type: "signal"; readonly data: unknown };

export function newCode(random: (count: number) => Uint8Array): string {
  // 240 is the largest multiple of 30 in a byte: values above it would make some letters more common.
  let code = "";
  while (code.length < CODE_LENGTH) for (const byte of random(CODE_LENGTH * 2)) if (byte < 240 && code.length < CODE_LENGTH) code += CODE_LETTERS[byte % CODE_LETTERS.length];
  return code;
}

/** Reads a code as people type it: small letters and spaces are fine. Undefined: this cannot be a code. */
export function readCode(text: string): string | undefined {
  const code = text.toUpperCase().replace(/[\s-]/g, "");
  return code.length === CODE_LENGTH && [...code].every((letter) => CODE_LETTERS.includes(letter)) ? code : undefined;
}

/** The people at one door. `count` survives a sleep of the Worker only as long as the Worker keeps it, which is enough for a limit. */
export class Door<Socket extends DoorSocket> {
  private readonly counts = new WeakMap<Socket, number>();
  private readonly code: string;
  private readonly site: string | undefined;
  private readonly sockets: () => Iterable<readonly [Socket, DoorRole]>;

  constructor(code: string, sockets: () => Iterable<readonly [Socket, DoorRole]>, site?: string) {
    this.code = code;
    this.site = site;
    this.sockets = sockets;
  }

  host(): Socket | undefined {
    for (const [socket, role] of this.sockets()) if (role.role === "host") return socket;
    return undefined;
  }

  /** The close code for a new socket, or undefined: it may come in. */
  refuses(role: DoorRole["role"]): number | undefined {
    if (role === "host") return this.host() ? CLOSE.taken : undefined;
    if (!this.host()) return CLOSE.noRoom;
    return [...this.sockets()].filter(([, other]) => other.role === "guest").length >= MAX_GUESTS ? CLOSE.full : undefined;
  }

  entered(socket: Socket, role: DoorRole): void {
    if (role.role === "host") this.tell(socket, { type: "open", code: this.code, ...(this.site ? { site: this.site } : {}) });
    else this.tell(this.host(), { type: "guest", from: role.id });
  }

  message(socket: Socket, role: DoorRole, text: unknown): void {
    if (text === "ping") return;
    if (typeof text !== "string" || text.length > MAX_MESSAGE) return socket.close(CLOSE.bad, "bad message");
    let message: { to?: unknown; data?: unknown };
    try {
      message = JSON.parse(text) as typeof message;
    } catch {
      return socket.close(CLOSE.bad, "bad message");
    }
    if (typeof message !== "object" || message === null) return socket.close(CLOSE.bad, "bad message");
    if (role.role === "host") {
      for (const [guest, other] of this.sockets()) if (other.role === "guest" && other.id === message.to) this.tell(guest, { type: "signal", data: message.data });
      return;
    }
    const count = (this.counts.get(socket) ?? 0) + 1;
    this.counts.set(socket, count);
    if (count > MAX_GUEST_MESSAGES) return socket.close(CLOSE.bad, "too many messages");
    this.tell(this.host(), { type: "signal", from: role.id, data: message.data });
  }

  left(role: DoorRole): void {
    if (role.role === "guest") return this.tell(this.host(), { type: "gone", from: role.id });
    for (const [guest, other] of this.sockets()) if (other.role === "guest") guest.close(CLOSE.hostLeft, "the host left");
  }

  private tell(socket: Socket | undefined, message: ToHost | ToGuest): void {
    try {
      socket?.send(JSON.stringify(message));
    } catch {
      // The socket closes at this moment. Its close event does the rest.
    }
  }
}
