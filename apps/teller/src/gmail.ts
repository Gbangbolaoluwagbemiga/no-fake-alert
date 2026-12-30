import { errMsg } from "./err";
/**
 * Gmail API inbox source: polls the merchant's mailbox with the read-only scope
 * (`https://www.googleapis.com/auth/gmail.readonly`) and a strict query, so Teller only ever
 * fetches the bank's alerts, never other mail. Each message is downloaded raw (`format=raw`)
 * because the DKIM signature covers the exact bytes; a parsed or re-encoded message would
 * no longer verify.
 *
 * Credentials are an OAuth client and a refresh token the merchant creates once for their own
 * Google account (docs/ADD_A_BANK.md has the steps). They are read from env, kept in memory
 * and never logged. Compared with IMAP, the read-only scope can't send, delete or change
 * mail, and the merchant can revoke it from their Google account at any time.
 */
export interface GmailConfig {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  /** Bank sender addresses or domains, e.g. ["alerts@testbank.nfa"]. Required. */
  from: string[];
  pollSecs: number;
  /** Only messages newer than this many days are considered. */
  newerThanDays?: number;
}

type Fetch = typeof fetch;
type Log = (msg: string, data?: Record<string, unknown>) => void;

const API = "https://gmail.googleapis.com/gmail/v1/users/me";

/** The Gmail search query: only mail from the bank, only recent. Quoted so an address can't widen it. */
export function gmailQuery(from: string[], newerThanDays = 2): string {
  const safe = from.map((f) => f.trim()).filter((f) => /^[A-Za-z0-9._%+@-]+$/.test(f));
  if (safe.length === 0) throw new Error("GMAIL_FROM is required: Teller only fetches the bank's alerts, never all mail.");
  return `from:(${safe.map((f) => `"${f}"`).join(" OR ")}) newer_than:${newerThanDays}d`;
}

/** Gmail returns raw messages as base64url; this gives back the exact RFC 5322 bytes as text. */
export function decodeRaw(raw: string): string {
  return Buffer.from(raw.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("latin1");
}

export interface GmailWatcher {
  check(): Promise<number>;
  close(): void;
}

/** 5,000 alerts in the two days the query covers. */
const MAX_PAGES = 50;

export function watchGmail(cfg: GmailConfig, submit: (eml: string, id: string) => void, log: Log = () => {}, fetchImpl: Fetch = fetch): GmailWatcher {
  const query = gmailQuery(cfg.from, cfg.newerThanDays);
  const done = new Set<string>();
  let token: { value: string; until: number } | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let checking: Promise<number> | null = null;

  async function accessToken() {
    if (token && Date.now() < token.until) return token.value;
    const r = await fetchImpl("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, refresh_token: cfg.refreshToken, grant_type: "refresh_token" }),
    });
    if (!r.ok) throw new Error(`Gmail token refresh failed: ${r.status}`);
    const j = (await r.json()) as { access_token: string; expires_in: number };
    token = { value: j.access_token, until: Date.now() + (j.expires_in - 60) * 1000 };
    return token.value;
  }

  async function get<T>(path: string): Promise<T> {
    const r = await fetchImpl(`${API}${path}`, { headers: { authorization: `Bearer ${await accessToken()}` } });
    if (r.status === 401) token = null;
    if (!r.ok) throw new Error(`Gmail API ${r.status} on ${path.split("?")[0]}`);
    return (await r.json()) as T;
  }

  async function run(): Promise<number> {
    // Gmail lists newest first, a page at a time: read every page, then work oldest first.
    const ids: string[] = [];
    let page: string | undefined;
    for (let i = 0; i < MAX_PAGES; i++) {
      const list = await get<{ messages?: Array<{ id: string }>; nextPageToken?: string }>(`/messages?maxResults=100&q=${encodeURIComponent(query)}${page ? `&pageToken=${encodeURIComponent(page)}` : ""}`);
      ids.push(...(list.messages ?? []).map((m) => m.id));
      page = list.nextPageToken;
      if (!page) break;
    }
    if (page) log("gmail: more alerts than Teller reads; the oldest were skipped", { read: ids.length });
    let n = 0;
    for (const id of ids.reverse()) {
      if (done.has(id)) continue;
      try {
        const m = await get<{ id: string; raw: string }>(`/messages/${encodeURIComponent(id)}?format=raw`);
        submit(decodeRaw(m.raw), `gmail:${id}`);
        done.add(id); // only once Teller has it
        n++;
      } catch (e) {
        // One unreadable message (deleted, say) must not hide the others; the next check tries it again.
        log("gmail message failed", { id, error: errMsg(e, 200) });
      }
    }
    return n;
  }

  const check = () => (checking ??= run().finally(() => { checking = null; }));
  const tick = () => check().catch((e) => log("gmail check failed", { error: errMsg(e, 200) }));
  void tick();
  timer = setInterval(tick, cfg.pollSecs * 1000);
  log("gmail watching", { query });
  return { check, close: () => { if (timer) clearInterval(timer); } };
}
