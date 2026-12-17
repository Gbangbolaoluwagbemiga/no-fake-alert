import { randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { Hono } from "hono";
import { z } from "zod";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { humanError, orders, signWebhook, webhookRegistrationMessage, type NfaNetwork, type WebhookEvent } from "@nofakealert/sdk";
import type { IndexedEvent } from "./indexer";
import { limiter } from "./ratelimit";
import type { Store } from "./store";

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

/** True for addresses a webhook must never reach: loopback, private, link-local, CGNAT, multicast, reserved. */
export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number) as [number, number];
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  const v = ip.toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
  if (mapped) return isPrivateAddress(mapped[1]!);
  return v === "::" || v === "::1" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe8") || v.startsWith("fe9") || v.startsWith("fea") || v.startsWith("feb") || v.startsWith("ff");
}

/**
 * A webhook URL must be https and resolve only to public addresses (no SSRF into the host's
 * network). Checked at registration and again before every delivery, since DNS can change.
 */
export async function checkWebhookUrl(raw: string, o: { allowLocal?: boolean; resolve?: (host: string) => Promise<string[]> } = {}): Promise<{ ok: true; url: URL } | { ok: false; reason: string }> {
  let url: URL;
  try { url = new URL(raw); } catch { return { ok: false, reason: "not a URL" }; }
  if (raw.length > 300) return { ok: false, reason: "URL too long" };
  if (url.username || url.password) return { ok: false, reason: "URLs with credentials aren't allowed" };
  if (url.protocol !== "https:" && !(o.allowLocal && url.protocol === "http:")) return { ok: false, reason: "webhooks must use https" };
  if (o.allowLocal) return { ok: true, url };
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal")) return { ok: false, reason: "that host isn't reachable from the public internet" };
  const resolve = o.resolve ?? (async (h: string) => (isIP(h) ? [h] : (await lookup(h, { all: true })).map((a) => a.address)));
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

export function platformService(o: { net: NfaNetwork; store: Store; log: Log; allowLocal?: boolean; fetchImpl?: Fetch; retryMs?: number[]; resolve?: (h: string) => Promise<string[]> }) {
  const fetchImpl = o.fetchImpl ?? fetch;
  const retryMs = o.retryMs ?? [0, 2_000, 10_000];
  const recent = new Map<string, Delivery[]>();
  const key = (platform: string) => `webhook:${platform}`;

  async function webhook(platform: string): Promise<Webhook | null> {
    const raw = await o.store.getKv(key(platform));
    return raw ? (JSON.parse(raw) as Webhook) : null;
  }

  function remember(platform: string, d: Delivery) {
    const list = recent.get(platform) ?? [];
    list.unshift(d);
    recent.set(platform, list.slice(0, 20));
  }

  /** Delivers one event, retrying on network errors and 5xx. At-least-once: receivers dedupe by event id. */
  async function deliver(ev: WebhookEvent, hook: Webhook): Promise<Delivery> {
    const body = JSON.stringify(ev);
    const d: Delivery = { eventId: ev.id, type: ev.type, orderId: ev.orderId, status: null, error: null, attempts: 0, at: new Date().toISOString() };
    for (const wait of retryMs) {
      if (wait) await new Promise((r) => setTimeout(r, wait));
      d.attempts++;
      const safe = await checkWebhookUrl(hook.url, { allowLocal: o.allowLocal, ...(o.resolve ? { resolve: o.resolve } : {}) });
      if (!safe.ok) { d.error = safe.reason; break; }
      try {
        const res = await fetchImpl(hook.url, {
          method: "POST",
          redirect: "manual",
          signal: AbortSignal.timeout(5_000),
          headers: { "content-type": "application/json", "user-agent": "nfa-webhooks/1", "nfa-signature": await signWebhook(hook.secret, body), "nfa-event-id": ev.id },
          body,
        });
        d.status = res.status;
        d.error = null;
        if (res.status < 500) break;
      } catch (e) {
        d.error = String((e as Error).message ?? e).slice(0, 120);
      }
    }
    remember(ev.platform, d);
    o.log("webhook delivered", { platform: ev.platform, type: ev.type, status: d.status, attempts: d.attempts, error: d.error });
    return d;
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
    deliveries: (platform: string) => recent.get(platform) ?? [],

    register,

    /** Indexer hook: sends each new nfa-attest event to its platform's webhook, if it has one. */
    async onEvents(events: IndexedEvent[]) {
      const jobs: Promise<Delivery>[] = [];
      for (const e of events) {
        const ev = toWebhookEvent(e);
        if (!ev) continue;
        const hook = await webhook(ev.platform);
        if (hook) jobs.push(deliver(ev, hook));
      }
      return Promise.allSettled(jobs);
    },

    deliver,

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
          deliveries: (recent.get(platform) ?? []).map(({ eventId, type, orderId, status, error, attempts, at }) => ({ eventId, type, orderId, status, error, attempts, at })),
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
