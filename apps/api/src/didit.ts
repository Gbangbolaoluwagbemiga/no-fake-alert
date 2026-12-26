import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Didit ID verification (document + liveness), the real KYC provider for the stolen-account name
 * match (T19). Didit checks the person's ID document and face; we keep only the normalised name it
 * read from the document, keyed by Stellar address.
 *
 * The API key never reaches the browser. The verdict is always re-read from Didit's decision
 * endpoint with our key, so neither a webhook body nor a redirect URL can assert "approved": a
 * webhook only tells us *when* to look, and its HMAC signature keeps strangers from making us look.
 */
export const DIDIT_BASE = "https://verification.didit.me";

export interface DiditConfig { apiKey: string; workflowId: string; webhookSecret: string; callbackUrl?: string; base?: string }
export interface DiditSession { sessionId: string; url: string }
export interface DiditDecision { sessionId: string; status: string; vendorData: string | null; firstName: string | null; lastName: string | null }

type Fetch = typeof fetch;

export function diditClient(cfg: DiditConfig, f: Fetch = fetch) {
  const base = cfg.base ?? DIDIT_BASE;
  const headers = { "x-api-key": cfg.apiKey, "content-type": "application/json", accept: "application/json" };
  return {
    /** A sandbox key: Didit simulates every result, so nobody's ID is really checked. Shown to users as test data. */
    sandbox: cfg.apiKey.startsWith("sk_test_"),
    /** One hosted verification session for `address`; Didit echoes `vendor_data` back in the decision. */
    async createSession(address: string): Promise<DiditSession> {
      const r = await f(`${base}/v3/session/`, {
        method: "POST", headers,
        body: JSON.stringify({ workflow_id: cfg.workflowId, vendor_data: address, ...(cfg.callbackUrl ? { callback: cfg.callbackUrl } : {}) }),
      });
      if (!r.ok) throw new Error(`Didit session failed (${r.status})`);
      const b = (await r.json()) as { session_id?: string; url?: string };
      if (!b.session_id || !b.url) throw new Error("Didit session reply had no url");
      return { sessionId: b.session_id, url: b.url };
    },
    async decision(sessionId: string): Promise<DiditDecision> {
      if (!/^[A-Za-z0-9-]{8,64}$/.test(sessionId)) throw new Error("bad session id");
      const r = await f(`${base}/v3/session/${sessionId}/decision/`, { headers });
      if (!r.ok) throw new Error(`Didit decision failed (${r.status})`);
      return parseDecision((await r.json()) as Record<string, unknown>);
    },
  };
}

export type Didit = ReturnType<typeof diditClient>;

/** Reads the fields we use from a decision. The name comes from the ID document check, never from user input. */
export function parseDecision(b: Record<string, unknown>): DiditDecision {
  const ids = b.id_verifications ?? (b.id_verification ? [b.id_verification] : []);
  const id = (Array.isArray(ids) ? ids[0] : null) as { first_name?: unknown; last_name?: unknown } | null;
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);
  return {
    sessionId: String(b.session_id ?? ""),
    status: String(b.status ?? ""),
    vendorData: str(b.vendor_data),
    firstName: str(id?.first_name),
    lastName: str(id?.last_name),
  };
}

/**
 * Didit's canonical JSON for X-Signature-V2: keys sorted at every level, no spaces, non-ASCII kept
 * as is, and whole-number floats written as integers. JavaScript already parses `1.0` as `1` and
 * leaves non-ASCII unescaped, so sorting is the part we add.
 */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
}

const MAX_SKEW_SECS = 300;

/**
 * Checks a webhook: the timestamp must be within five minutes (stops replays of an old delivery)
 * and the HMAC-SHA256 of the canonical body must match X-Signature-V2, or X-Signature-V2-Previous
 * while Didit rotates the secret. Returns the parsed body, or null.
 */
export function verifyWebhook(rawBody: string, h: { signature?: string | null; previous?: string | null; timestamp?: string | null }, secret: string, nowSecs = Math.floor(Date.now() / 1000)): Record<string, unknown> | null {
  const ts = Number(h.timestamp);
  if (!Number.isFinite(ts) || Math.abs(nowSecs - ts) > MAX_SKEW_SECS) return null;
  let body: Record<string, unknown>;
  try { body = JSON.parse(rawBody) as Record<string, unknown>; } catch { return null; }
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const want = createHmac("sha256", secret).update(canonicalJson(body), "utf8").digest();
  const ok = (sig?: string | null) => {
    if (!sig || !/^[0-9a-f]{64}$/i.test(sig)) return false;
    return timingSafeEqual(Buffer.from(sig, "hex"), want);
  };
  return ok(h.signature) || ok(h.previous) ? body : null;
}
