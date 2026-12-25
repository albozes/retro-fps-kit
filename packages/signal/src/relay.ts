// The relay of multiplayer (Cloudflare TURN): it hides the internet address of a player from the other players.
// It costs money above 1,000 GB each month, so this keeper counts and stops it before that. It has no Cloudflare types: tests run it in Node.

export interface RelaySecrets {
  readonly TURN_KEY_ID?: string;
  readonly TURN_KEY_API_TOKEN?: string;
  /** May only read the analytics of the account. */
  readonly ANALYTICS_TOKEN?: string;
  readonly ACCOUNT_ID: string;
}

export interface RelayRules {
  /** Above this traffic in a month, the relay stops until the next month. The free part is 1,000 GB. */
  readonly monthGigabytes: number;
  /** One pass with more traffic than this in a month is not a player. */
  readonly passGigabytes: number;
  readonly passSeconds: number;
  readonly checkSeconds: number;
}

export const relayRules: RelayRules = { monthGigabytes: 800, passGigabytes: 25, passSeconds: 12 * 3600, checkSeconds: 300 };

/** What the keeper remembers between two calls. */
export interface RelayMemory {
  /** The open passes: user name and end, in milliseconds. */
  readonly passes: Readonly<Record<string, number>>;
  readonly checkedAt: number;
  /** The month of `checkedAt`, for example 2026-12. */
  readonly month: string;
  readonly open: boolean;
}

export const emptyMemory: RelayMemory = { passes: {}, checkedAt: 0, month: "", open: false };

export interface RelayStore {
  read(): Promise<RelayMemory>;
  write(memory: RelayMemory): Promise<void>;
}

const GIGABYTE = 1e9;
const QUERY = `query usage($account: string, $from: Date, $to: Date) { viewer { accounts(filter: { accountTag: $account }) {
  total: callsTurnUsageAdaptiveGroups(limit: 1, filter: { date_geq: $from, date_leq: $to }) { sum { egressBytes } }
  passes: callsTurnUsageAdaptiveGroups(limit: 100, filter: { date_geq: $from, date_leq: $to }, orderBy: [sum_egressBytes_DESC]) { dimensions { username } sum { egressBytes } }
} } }`;

interface Group {
  readonly dimensions?: { readonly username?: string };
  readonly sum: { readonly egressBytes: number };
}

export class RelayKeeper {
  private readonly secrets: RelaySecrets;
  private readonly store: RelayStore;
  private readonly request: (url: string, init: RequestInit) => Promise<Response>;
  private readonly now: () => number;
  private readonly rules: RelayRules;

  constructor(secrets: RelaySecrets, store: RelayStore, request: (url: string, init: RequestInit) => Promise<Response>, now: () => number = Date.now, rules: RelayRules = relayRules) {
    this.secrets = secrets;
    this.store = store;
    this.request = request;
    this.now = now;
    this.rules = rules;
  }

  /** Tells if a player can get a pass now. */
  async isOpen(): Promise<boolean> {
    const { TURN_KEY_ID, TURN_KEY_API_TOKEN, ANALYTICS_TOKEN } = this.secrets;
    if (!TURN_KEY_ID || !TURN_KEY_API_TOKEN || !ANALYTICS_TOKEN) return false;
    const memory = await this.store.read();
    const fresh = this.now() - memory.checkedAt < this.rules.checkSeconds * 1000 && memory.month === this.month();
    return fresh ? memory.open : this.check();
  }

  /** A pass for one player: the `iceServers` of the browser. Undefined: the relay is closed. */
  async pass(): Promise<unknown> {
    if (!(await this.isOpen())) return undefined;
    const answer = await this.request(`${this.key()}/credentials/generate-ice-servers`, {
      method: "POST",
      headers: { ...this.keyHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ ttl: this.rules.passSeconds }),
    });
    if (!answer.ok) throw new Error(`Cloudflare gave no relay pass: ${answer.status}`);
    const { iceServers } = (await answer.json()) as { iceServers: readonly { readonly username?: string }[] };
    const username = iceServers.find((server) => server.username)?.username;
    if (!username) throw new Error("The relay pass has no user name.");
    const memory = await this.store.read();
    await this.store.write({ ...memory, passes: { ...memory.passes, [username]: this.now() + this.rules.passSeconds * 1000 } });
    return iceServers;
  }

  /** Reads the traffic of this month. It cancels passes at the limit. Without an answer, the relay gives no new passes. */
  async check(): Promise<boolean> {
    const month = this.month();
    let open = false;
    let cancel: (username: string) => boolean = () => false;
    try {
      const { total, passes } = await this.usage(month);
      open = total < this.rules.monthGigabytes * GIGABYTE;
      cancel = (username) => !open || (passes.get(username) ?? 0) > this.rules.passGigabytes * GIGABYTE;
    } catch (error) {
      console.error("The relay usage has no answer. The relay gives no new passes.", error);
    }
    const kept: Record<string, number> = {};
    for (const [username, end] of Object.entries((await this.store.read()).passes)) {
      if (end <= this.now()) continue;
      if (!cancel(username) || !(await this.revoke(username))) kept[username] = end;
    }
    // A pass can come in while the check runs. It stays on the list.
    const { passes: newest } = await this.store.read();
    const before = this.now();
    for (const [username, end] of Object.entries(newest)) if (end > before + (this.rules.passSeconds - 60) * 1000 && !cancel(username)) kept[username] = end;
    await this.store.write({ passes: kept, checkedAt: this.now(), month, open });
    return open;
  }

  /** True while passes are open: then the check must run again. */
  async busy(): Promise<boolean> {
    return Object.values((await this.store.read()).passes).some((end) => end > this.now());
  }

  private async usage(month: string): Promise<{ total: number; passes: Map<string, number> }> {
    const answer = await this.request("https://api.cloudflare.com/client/v4/graphql", {
      method: "POST",
      headers: { Authorization: `Bearer ${this.secrets.ANALYTICS_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query: QUERY, variables: { account: this.secrets.ACCOUNT_ID, from: `${month}-01`, to: new Date(this.now()).toISOString().slice(0, 10) } }),
    });
    if (!answer.ok) throw new Error(`The analytics answered ${answer.status}.`);
    const { data, errors } = (await answer.json()) as { data?: { viewer: { accounts: readonly { total: readonly Group[]; passes: readonly Group[] }[] } }; errors?: unknown };
    const account = data?.viewer.accounts[0];
    if (!account || (Array.isArray(errors) && errors.length > 0)) throw new Error(`The analytics gave no numbers: ${JSON.stringify(errors)}`);
    return {
      total: account.total[0]?.sum.egressBytes ?? 0,
      passes: new Map(account.passes.map(({ dimensions, sum }) => [dimensions?.username ?? "", sum.egressBytes])),
    };
  }

  private async revoke(username: string): Promise<boolean> {
    const answer = await this.request(`${this.key()}/credentials/${encodeURIComponent(username)}/revoke`, { method: "POST", headers: this.keyHeaders() });
    if (!answer.ok) console.error(`A relay pass was not cancelled: ${answer.status}`);
    return answer.ok;
  }

  private key(): string {
    return `https://rtc.live.cloudflare.com/v1/turn/keys/${this.secrets.TURN_KEY_ID}`;
  }

  private keyHeaders(): Record<string, string> {
    return { Authorization: `Bearer ${this.secrets.TURN_KEY_API_TOKEN}` };
  }

  private month(): string {
    return new Date(this.now()).toISOString().slice(0, 7);
  }
}
