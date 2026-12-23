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
  const given = new URL(req.url, "http://teller").searchParams.get("token");
  if (!given) return null;
  // Compare fixed-length digests so neither the length nor the content leaks through timing.
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(linkToken).digest();
  return timingSafeEqual(a, b) ? "token" : null;
}

/** Path part of a request URL, so `/telegram-link?token=…` routes like `/telegram-link`. */
export const pathOf = (url: string | undefined) => new URL(url ?? "/", "http://teller").pathname;
