import { Hono } from "hono";
import { z } from "zod";
import { verifyWebhook } from "./didit";
import type { Kyc } from "./kyc";
import { limiter } from "./ratelimit";

const ADDRESS = /^[GC][A-Z2-7]{55}$/;
const ip = (c: { req: { header(n: string): string | undefined } }) => c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";

/**
 * Mounted at /kyc. The hosted site offers only Didit (ID document + liveness); a local run without
 * Didit keys offers the MOCK provider (a typed name, no identity check). Anyone may ask whether an
 * address is verified; the name itself is never returned.
 */
export function kycRoutes(kyc: Kyc | undefined, diditWebhookSecret: string | undefined) {
  const app = new Hono();
  const kycLimit = limiter(10, 60 * 60_000);
  app.get("/:address", async (c) => {
    const a = c.req.param("address");
    if (!ADDRESS.test(a)) return c.json({ error: "A Stellar address is required." }, 400);
    const r = await kyc?.get(a);
    return c.json({ verified: !!r, provider: r?.provider ?? kyc?.provider ?? null, mock: (r?.provider ?? kyc?.provider) === "mock", sandbox: !!r?.sandbox, offers: kyc?.offers ?? { mock: false, didit: false, diditSandbox: false } });
  });
  app.post("/didit/session", async (c) => {
    if (!kyc?.offers.didit) return c.json({ error: "Didit verification isn't configured here." }, 503);
    const lim = kycLimit(ip(c));
    if (!lim.ok) return c.json({ error: `Too many requests. Try again in ${lim.retryAfter}s.` }, 429);
    const b = z.object({ address: z.string().regex(ADDRESS) }).safeParse(await c.req.json().catch(() => ({})));
    if (!b.success) return c.json({ error: "A Stellar address is required." }, 400);
    try {
      const r = await kyc.startDidit(b.data.address);
      return r.ok ? c.json({ url: r.url, sessionId: r.sessionId }) : c.json({ error: r.error }, 503);
    } catch {
      return c.json({ error: "Couldn't start the ID check. Try again in a minute." }, 502);
    }
  });
  /** After Didit's redirect: re-reads the decision from Didit (the redirect's own status is ignored). */
  app.post("/didit/complete", async (c) => {
    if (!kyc?.offers.didit) return c.json({ error: "Didit verification isn't configured here." }, 503);
    const lim = kycLimit(ip(c));
    if (!lim.ok) return c.json({ error: `Too many requests. Try again in ${lim.retryAfter}s.` }, 429);
    const b = z.object({ sessionId: z.string().regex(/^[A-Za-z0-9-]{8,64}$/) }).safeParse(await c.req.json().catch(() => ({})));
    if (!b.success) return c.json({ error: "sessionId is required" }, 400);
    try {
      const r = await kyc.completeDidit(b.data.sessionId);
      return r.ok ? c.json({ status: r.status, verified: r.status === "Approved" }) : c.json({ error: r.error }, 409);
    } catch {
      return c.json({ error: "Couldn't read the ID check result. Try again in a minute." }, 502);
    }
  });
  /**
   * Didit webhook. The body is checked against X-Signature-V2 (canonical JSON) within a 5-minute
   * window, deduplicated on event_id, and only then used as a cue to re-read the decision.
   */
  app.post("/didit/webhook", async (c) => {
    if (!kyc?.offers.didit || !diditWebhookSecret) return c.json({ error: "Didit verification isn't configured here." }, 503);
    const raw = await c.req.text();
    if (raw.length > 256 * 1024) return c.json({ error: "too large" }, 413);
    const body = verifyWebhook(raw, { signature: c.req.header("x-signature-v2"), previous: c.req.header("x-signature-v2-previous"), timestamp: c.req.header("x-timestamp") }, diditWebhookSecret);
    if (!body) return c.json({ error: "bad signature" }, 401);
    const eventId = typeof body.event_id === "string" ? body.event_id : null;
    if (eventId && (await kyc.eventSeen(eventId))) return c.json({ ok: true, duplicate: true });
    const sessionId = typeof body.session_id === "string" ? body.session_id : null;
    if (sessionId && body.status === "Approved") {
      const r = await kyc.completeDidit(sessionId).catch(() => null);
      // A Didit outage shouldn't lose the event: answer 500 so Didit retries the delivery.
      if (!r) return c.json({ error: "decision unavailable" }, 500);
    }
    if (eventId) await kyc.markEvent(eventId);
    return c.json({ ok: true });
  });
  app.post("/mock", async (c) => {
    if (!kyc) return c.json({ error: "KYC isn't configured here." }, 503);
    const lim = kycLimit(ip(c));
    if (!lim.ok) return c.json({ error: `Too many requests. Try again in ${lim.retryAfter}s.` }, 429);
    const b = z.object({ address: z.string().regex(ADDRESS), fullName: z.string().min(3).max(64) }).safeParse(await c.req.json().catch(() => ({})));
    if (!b.success) return c.json({ error: "address and fullName are required" }, 400);
    const r = await kyc.mockVerify(b.data.address, b.data.fullName);
    return r.ok ? c.json({ verified: true, provider: "mock", mock: true }) : c.json({ error: r.error }, 409);
  });

  return app;
}
