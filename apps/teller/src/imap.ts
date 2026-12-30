import { ImapFlow } from "imapflow";
import { errMsg } from "./err";

/**
 * Inbox source 2 (CLAUDE.md 4.4): IMAP with an app password, filtered by sender.
 *
 * Privacy trade-offs, in order of preference:
 *   - Best: a mailbox used only for bank alerts (a forwarding rule from the main inbox). Teller
 *     then has credentials for nothing else.
 *   - Acceptable: the main mailbox with an app password. IMAP can't be scoped, so these
 *     credentials could read everything. Teller only ever *searches* for the bank's sender and
 *     fetches those messages; nothing else is downloaded.
 * Either way the email stays on this machine and only the proof leaves it. imapflow's logger
 * is off, so no message content reaches the logs.
 *
 * Teller looks at every matching message from the last day, read or not: a merchant who opens
 * the alert on their phone before Teller polls must not lose the auto-release. Each message is
 * handed to `submit` once per run (and marked \Seen). After a restart the day's alerts are seen
 * again; they match no open order any more, and the chain refuses a reused alert anyway (T7).
 */
export interface ImapConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  mailbox: string;
  /** Bank sender addresses or domains to accept, e.g. ["alerts@testbank.nfa"]. Required: Teller never fetches all mail. */
  from: string[];
  /** Fallback poll for servers without IDLE. */
  pollSecs: number;
  /** Tests only: accept a self-signed certificate. */
  insecureTls?: boolean;
}

export interface ImapWatcher {
  /** Fetches new matching messages now. Returns how many were submitted. */
  check(): Promise<number>;
  close(): Promise<void>;
}

type Log = (msg: string, data?: Record<string, unknown>) => void;

/** IMAP SINCE has day granularity; a day back covers alerts that arrived just before midnight. */
const LOOKBACK_MS = 24 * 60 * 60_000;

export async function watchImap(cfg: ImapConfig, submit: (eml: string, id: string) => void, log: Log = () => {}): Promise<ImapWatcher> {
  if (cfg.from.length === 0) throw new Error("IMAP_FROM is required: Teller only fetches the bank's alerts, never all mail.");
  let client: ImapFlow | null = null;
  let closed = false;
  let checking: Promise<number> | null = null;
  let backoff = 1_000;
  const done = new Set<string>();

  const connect = async () => {
    const c = new ImapFlow({
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      auth: { user: cfg.user, pass: cfg.pass },
      logger: false,
      ...(cfg.insecureTls ? { tls: { rejectUnauthorized: false } } : {}),
    });
    c.on("error", (e: Error) => log("imap error", { error: e.message.slice(0, 200) }));
    c.on("exists", () => { void check().catch(() => undefined); });
    c.on("close", () => {
      if (closed) return;
      log("imap connection closed; reconnecting", { inMs: backoff });
      setTimeout(() => { void start(); }, backoff);
      backoff = Math.min(backoff * 2, 60_000);
    });
    await c.connect();
    await c.mailboxOpen(cfg.mailbox);
    backoff = 1_000;
    client = c;
    log("imap connected", { host: cfg.host, mailbox: cfg.mailbox, senders: cfg.from.length });
  };

  const start = async () => {
    try { await connect(); await check(); }
    catch (e) {
      log("imap connect failed", { error: (e as Error).message.slice(0, 200), retryInMs: backoff });
      if (!closed) setTimeout(() => { void start(); }, backoff);
      backoff = Math.min(backoff * 2, 60_000);
    }
  };

  const fetchNew = async (): Promise<number> => {
    const c = client;
    if (!c || !c.usable) return 0;
    const since = new Date(Date.now() - LOOKBACK_MS);
    const query = cfg.from.length === 1 ? { since, from: cfg.from[0]! } : { since, or: cfg.from.map((f) => ({ from: f })) };
    const uids = (await c.search(query, { uid: true })) || [];
    let n = 0;
    for (const uid of uids) {
      const key = `${c.mailbox && typeof c.mailbox === "object" ? c.mailbox.uidValidity : ""}:${uid}`;
      if (done.has(key)) continue;
      const msg = await c.fetchOne(String(uid), { source: true }, { uid: true });
      if (!msg || !msg.source) continue;
      submit(msg.source.toString("utf8"), `imap:${uid}`);
      done.add(key); // only once Teller has it
      await c.messageFlagsAdd(String(uid), ["\\Seen"], { uid: true });
      n++;
    }
    return n;
  };

  /** One check at a time: IDLE "exists" events and the poll can fire together. */
  const check = (): Promise<number> => {
    checking ??= fetchNew().finally(() => { checking = null; });
    return checking;
  };

  await start();
  const timer = setInterval(() => { void check().catch((e) => log("imap check failed", { error: errMsg(e, 200) })); }, cfg.pollSecs * 1000);
  timer.unref();

  return {
    check,
    async close() {
      closed = true;
      clearInterval(timer);
      await client?.logout().catch(() => undefined);
    },
  };
}
