import { randomBytes } from "node:crypto";
import { Hono } from "hono";
import { z } from "zod";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { humanError, orders, signWebhook, webhookRegistrationMessage, type NfaNetwork, type WebhookEvent } from "@nofakealert/sdk";
import type { IndexedEvent } from "./indexer";
import { errMsg } from "./err";
import { limiter } from "./ratelimit";
import type { HookRow, Store } from "./store";
import { isPrivateAddress, postPublic, postWithFetch, resolveAll, type Resolve, type SendHook } from "./webhook-send";

/**
 * The platform integration API: any P2P platform, OTC desk or wallet that opens orders on
 * nfa-attest can read them here and get a signed webhook when a proof verifies one.
 *
 * Nothing here is trusted for the money decision. The chain is: every read below is a fresh
 * contract simulation, and the webhook is a convenience telling the platform to look. A
 * platform that wants no trust in this server calls `is_verified` itself (SDK: orders()).
 */

type Log = (msg: string, data?: Record<string, unknown>) => void;
type Fetch = typeof fetch;

export interface Webhook { url: string; secret: string; createdAt: string }
export interface Delivery { eventId: string; type: string; orderId: string; status: number | null; error: string | null; attempts: number; at: string }

const HEX32 = /^[0-9a-f]{64}$/;
const REG_TOLERANCE_SECS = 300;

/**
 * A webhook URL must be https and resolve only to public addresses (no SSRF into the host's
 * network). Checked at registration and before every delivery; the delivery's own connection
 * enforces it once more (webhook-send.ts), since DNS can change in between.
 */
export async function checkWebhookUrl(raw: string, o: { allowLocal?: boolean; resolve?: Resolve } = {}): Promise<{ ok: true; url: URL } | { ok: false; reason: string }> {
  let url: URL;
  try { url = new URL(raw); } catch { return { ok: false, reason: "not a URL" }; }
  if (raw.length > 300) return { ok: false, reason: "URL too long" };
  if (url.username || url.password) return { ok: false, reason: "URLs with credentials aren't allowed" };
  if (url.protocol !== "https:" && !(o.allowLocal && url.protocol === "http:")) return { ok: false, reason: "webhooks must use https" };
  if (o.allowLocal) return { ok: true, url };
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal")) return { ok: false, reason: "that host isn't reachable from the public internet" };
  const resolve = o.resolve ?? resolveAll;
  let addrs: string[];
  try { addrs = await resolve(host); } catch { return { ok: false, reason: "the host doesn't resolve" }; }
  if (!addrs.length || addrs.some(isPrivateAddress)) return { ok: false, reason: "the host resolves to a private address" };
  return { ok: true, url };
}

/** JSON-safe copy of contract values: bigints as strings, bytes (Buffer or Uint8Array) as hex. */
export function jsonSafe(v: unknown): unknown {
  return JSON.parse(JSON.stringify(v, (_k, x) => {
    if (typeof x === "bigint") return x.toString();
    if (x instanceof Uint8Array) return Buffer.from(x).toString("hex");
    if (x && typeof x === "object" && x.type === "Buffer" && Array.isArray(x.data)) return Buffer.from(x.data).toString("hex");
    return x;
  }));
}

/** Verifies a registration body: signed by the platform's own Stellar key, recently. */
export function checkRegistration(b: { platform: string; url: string; timestamp: number; signature: string }, nowSecs = Math.floor(Date.now() / 1000)): string | null {
  if (!StrKey.isValidEd25519PublicKey(b.platform)) return "platform must be the G… account that opens your orders (contract accounts: ask us)";
  if (Math.abs(nowSecs - b.timestamp) > REG_TOLERANCE_SECS) return "timestamp is more than 5 minutes off; sign a fresh registration";
  const sig = Buffer.from(b.signature, "base64");
  if (sig.length !== 64) return "signature must be a base64 ed25519 signature";
  const ok = Keypair.fromPublicKey(b.platform).verify(Buffer.from(webhookRegistrationMessage(b.platform, b.url, b.timestamp)), sig);
  return ok ? null : "signature doesn't match: sign webhookRegistrationMessage(platform, url, timestamp) with the platform key";
}

/** Turns an indexed nfa-attest event into the webhook body. */
export function toWebhookEvent(e: IndexedEvent): WebhookEvent | null {
  const v = e.value as Record<string, unknown>;
  if (e.contract !== "attest" || !["order_opened", "payment_verified", "order_cancelled"].includes(e.topic)) return null;
  const { platform, order_id, ...data } = v;
  if (typeof platform !== "string" || typeof order_id !== "string") return null;
  return { id: e.id, type: e.topic as WebhookEvent["type"], platform, orderId: order_id, tx: e.tx, ledger: e.ledger, at: e.at, data };
}

/** Waits after each failed delivery: quick at first, then up to a day apart, about two days in all. */
const HOOK_RETRY_MS = [2_000, 10_000, 60_000, 5 * 60_000, 30 * 60_000, 2 * 3_600_000, 6 * 3_600_000, 12 * 3_600_000, 24 * 3_600_000];
const KEEP_MS = 7 * 24 * 3_600_000;

export function platformService(o: { net: NfaNetwork; store: Store; log: Log; allowLocal?: boolean; fetchImpl?: Fetch; send?: SendHook; retryMs?: number[]; resolve?: Resolve; now?: () => number }) {
  const send = o.send ?? (o.fetchImpl || o.allowLocal ? postWithFetch(o.fetchImpl ?? fetch) : postPublic(o.resolve));
  const retryMs = o.retryMs ?? HOOK_RETRY_MS;
  const now = o.now ?? Date.now;
  const key = (platform: string) => `webhook:${platform}`;

  async function webhook(platform: string): Promise<Webhook | null> {
    const raw = await o.store.getKv(key(platform));
    return raw ? (JSON.parse(raw) as Webhook) : null;
  }

  const toDelivery = (r: HookRow): Delivery => ({ eventId: r.id, type: r.type, orderId: r.orderId, status: r.status, error: r.error, attempts: r.attempts, at: r.at });
  const deliveries = async (platform: string) => (await o.store.recentHooks(platform, 20)).map(toDelivery);

  /**
   * Saves a delivery for each nfa-attest event whose platform has a webhook. The indexer calls this
   * BEFORE it moves its cursor: if the server stops in between, the events are read again, and a
   * row that exists is kept as it is.
   */
  async function queue(events: IndexedEvent[]) {
    const rows: HookRow[] = [];
    for (const e of events) {
      const ev = toWebhookEvent(e);
      if (!ev || !(await webhook(ev.platform))) continue;
      rows.push({ id: ev.id, platform: ev.platform, type: ev.type, orderId: ev.orderId, body: JSON.stringify(ev), state: "pending", attempts: 0, status: null, error: null, nextAt: now(), at: new Date(now()).toISOString() });
    }
    if (rows.length) await o.store.queueHooks(rows);
  }

  /** One delivery attempt. Any 2xx is the platform's receipt; everything else is tried again later. */
  async function attempt(r: HookRow) {
    r.attempts++;
    r.status = null;
    r.error = null;
    const hook = await webhook(r.platform);
    const safe = hook ? await checkWebhookUrl(hook.url, { allowLocal: o.allowLocal, ...(o.resolve ? { resolve: o.resolve } : {}) }) : null;
    if (!hook || !safe) r.error = "no webhook registered";
    else if (!safe.ok) r.error = safe.reason;
    else {
      try {
        r.status = await send(hook.url, { "content-type": "application/json", "user-agent": "nfa-webhooks/1", "nfa-signature": await signWebhook(hook.secret, r.body), "nfa-event-id": r.id }, r.body);
      } catch (e) {
        r.error = errMsg(e, 120);
      }
    }
    const wait = retryMs[r.attempts - 1];
    r.at = new Date(now()).toISOString();
    if (r.status !== null && r.status >= 200 && r.status < 300) r.state = "delivered";
    else if (r.status === 410 || wait === undefined) r.state = "failed"; // 410 Gone: the platform asked us to stop
    else r.nextAt = now() + wait;
    await o.store.saveHook(r);
    o.log("webhook attempt", { platform: r.platform, type: r.type, state: r.state, status: r.status, attempts: r.attempts, error: r.error });
  }

  let pumping: Promise<void> | null = null;
  /** Sends every delivery that is due. One pass at a time, so a delivery is never sent twice at once. */
  function pump(): Promise<void> {
    pumping ??= (async () => {
      for (;;) {
        const due = await o.store.dueHooks(now(), 20);
        if (!due.length) return;
        await Promise.all(due.map(attempt));
      }
    })().finally(() => { pumping = null; });
    return pumping;
  }

  async function register(b: { platform: string; url: string; timestamp: number; signature: string }): Promise<{ ok: true; secret: string } | { ok: false; reason: string }> {
    const bad = checkRegistration(b);
    if (bad) return { ok: false, reason: bad };
    const safe = await checkWebhookUrl(b.url, { allowLocal: o.allowLocal, ...(o.resolve ? { resolve: o.resolve } : {}) });
    if (!safe.ok) return safe;
    // A new secret on every registration: re-registering is how a platform rotates it.
    const secret = `whsec_${randomBytes(24).toString("hex")}`;
    await o.store.setKv(key(b.platform), JSON.stringify({ url: b.url, secret, createdAt: new Date().toISOString() } satisfies Webhook));
    o.log("webhook registered", { platform: b.platform, host: safe.url.host });
    return { ok: true, secret };
  }

  return {
    webhook,
    deliveries,
    register,
    queue,
    pump,

    /** Retries whatever is due, including deliveries left over from before a restart. */
    start(everyMs = 2_000) {
      const tick = () => void pump().catch((e) => o.log("webhook pass failed", { error: errMsg(e) }));
      const prune = () => void o.store.pruneHooks(now() - KEEP_MS).catch((e) => o.log("webhook clean-up failed", { error: errMsg(e) }));
      tick();
      prune();
      const timers = [setInterval(tick, everyMs), setInterval(prune, 3_600_000)];
      for (const t of timers) t.unref();
      return () => timers.forEach(clearInterval);
    },

    /** The /v1 routes. */
    routes() {
      const app = new Hono();
      const read = orders(o.net);
      const regLimit = limiter(20, 60 * 60_000);
      const ip = (c: { req: { header(n: string): string | undefined } }) => c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
      const json = jsonSafe;

      app.get("/attest", async (c) => c.json({ contract: o.net.contracts.attest, verifier: o.net.contracts.verifier, registry: o.net.contracts.registry, totals: json(await read.totals()) }));

      app.get("/platforms/:platform", async (c) => {
        const platform = c.req.param("platform");
        if (!/^[GC][A-Z2-7]{55}$/.test(platform)) return c.json({ error: "bad platform address" }, 400);
        const hook = await webhook(platform);
        return c.json({
          platform,
          stats: json(await read.stats(platform)),
          webhook: hook ? { host: new URL(hook.url).host, since: hook.createdAt } : null,
          deliveries: await deliveries(platform),
        });
      });

      /** One order, read from the chain now, plus its indexed events. */
      app.get("/orders/:platform/:orderId", async (c) => {
        const { platform, orderId } = c.req.param();
        if (!/^[GC][A-Z2-7]{55}$/.test(platform) || !HEX32.test(orderId)) return c.json({ error: "use /v1/orders/<platform G…>/<64-hex order id>" }, 400);
        let order;
        try { order = await read.get(platform, orderId); } catch (e) { return c.json({ error: humanError(e, "attest", o.net) }, 404); }
        const verification = order.status === 1 ? await read.verification(platform, orderId).catch(() => null) : null;
        const events = (await o.store.events({ contract: "attest", limit: 500 })).filter((e) => {
          const v = e.value as Record<string, unknown>;
          return v.platform === platform && v.order_id === orderId;
        });
        return c.json({ order: json(order), verification: verification ? json(verification) : null, events });
      });

      app.post("/webhooks", async (c) => {
        const lim = regLimit(ip(c));
        if (!lim.ok) return c.json({ error: `Too many registrations. Try again in ${lim.retryAfter}s.` }, 429);
        const b = z.object({ platform: z.string(), url: z.string().max(300), timestamp: z.number().int(), signature: z.string().max(200) }).safeParse(await c.req.json().catch(() => ({})));
        if (!b.success) return c.json({ error: "Send { platform, url, timestamp, signature } (see webhookRegistration in @nofakealert/sdk)." }, 400);
        const r = await register(b.data);
        if (!r.ok) return c.json({ error: r.reason }, 400);
        return c.json({ secret: r.secret, note: "Shown once. Verify each delivery's nfa-signature header with verifyWebhook(secret, rawBody, header)." });
      });
      return app;
    },
  };
}

export type PlatformService = ReturnType<typeof platformService>;
