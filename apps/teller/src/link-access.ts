import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Who may ask this Teller for a fresh private Telegram link (GET /telegram-link).
 *
 * On the merchant's own computer: only requests from the same machine. A Teller deployed to the
 * merchant's cloud (Render, Railway) can't be reached locally, so there it also accepts
 * `?token=` equal to TELLER_LINK_TOKEN, a random value the merchant set when deploying. The link
 * only routes Teller's alerts to a Telegram chat; it grants no power over funds (T32).
 */
export function linkAccess(req: { url: string; remoteAddress?: string | undefined }, linkToken?: string): "local" | "token" | null {
  if (/^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(req.remoteAddress ?? "")) return "local";
  if (!linkToken) return null;
  return tokenMatches(new URL(req.url, "http://teller").searchParams.get("token"), linkToken) ? "token" : null;
}

/** Constant-time token check: compares fixed-length digests, so neither length nor content leaks through timing. */
export function tokenMatches(given: string | null | undefined, expected: string | undefined): boolean {
  if (!given || !expected) return false;
  return timingSafeEqual(createHash("sha256").update(given).digest(), createHash("sha256").update(expected).digest());
}

/** The token in an `Authorization: Bearer <token>` header. */
export const bearerOf = (header: string | undefined) => /^Bearer\s+(\S+)$/i.exec(header ?? "")?.[1] ?? null;

/** Largest alert the HTTP inbox accepts: bank alerts are a few tens of KiB. */
export const MAX_ALERT_BYTES = 256 * 1024;

/**
 * Reads a request body up to `max` bytes. Resolves null if it's larger, without buffering the
 * rest, so a huge upload can't exhaust memory.
 */
export function readBody(req: AsyncIterable<Buffer | string>, max = MAX_ALERT_BYTES): Promise<string | null> {
  return (async () => {
    const parts: Buffer[] = [];
    let n = 0;
    for await (const c of req) {
      const b = typeof c === "string" ? Buffer.from(c) : c;
      n += b.length;
      if (n > max) return null;
      parts.push(b);
    }
    return Buffer.concat(parts).toString("utf8");
  })();
}

/** Path part of a request URL, so `/telegram-link?token=…` routes like `/telegram-link`. */
export const pathOf = (url: string | undefined) => new URL(url ?? "/", "http://teller").pathname;

/**
 * The key an HTTP-inbox alert's job is filed under: a deal id, or a platform order's tag
 * (order-<64 hex>, the nfa-attest order id). Anything else is ignored, never echoed back.
 */
export function jobTag(v: string | null | undefined): string | undefined {
  return v && /^(\d{1,19}|order-[0-9a-f]{64})$/.test(v) ? v : undefined;
}
