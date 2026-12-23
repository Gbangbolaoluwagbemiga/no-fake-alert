/**
 * The cloud desk (D-040): a second TestBank merchant whose Teller is NOT in this server. It runs as
 * its own always-on service, deployed from apps/teller/Dockerfile like any merchant's cloud Teller
 * (D-038). This server holds none of its keys; it only delivers TestBank alerts to the Teller's
 * HTTP inbox and reads job progress back, both with the Teller's inbox token.
 */
export const CLOUD_DESK = {
  name: "NFA CLOUD DESK",
  alertAddress: "cloud@merchant.testbank.nfa",
  bank: "TestBank",
  accountNumber: "0012347788",
  last4: 7788,
};

export interface CloudJob { id: string; outcome: string; tx: string | null; steps: unknown[]; tampered: boolean }

export interface CloudTellerConfig { url: string; token: string; adId: number }

export function cloudTeller(cfg: CloudTellerConfig, f: typeof fetch = fetch, timeoutMs = 15_000) {
  const base = cfg.url.replace(/\/+$/, "");
  const auth = { authorization: `Bearer ${cfg.token}` };
  const req = async (path: string, init?: RequestInit) => {
    const r = await f(`${base}${path}`, { ...init, headers: { ...auth, ...(init?.headers ?? {}) }, signal: AbortSignal.timeout(timeoutMs) });
    const body = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    if (!r.ok) throw new Error(`cloud Teller ${path.split("?")[0]}: ${typeof body.error === "string" ? body.error : `HTTP ${r.status}`}`);
    return body;
  };
  return {
    adId: cfg.adId,
    /** Hands an alert to the cloud Teller. Resolves with its job id once the Teller has queued it. */
    async deliver(eml: string, dealId: string, tampered: boolean): Promise<string> {
      const body = await req(`/inbox?deal=${encodeURIComponent(dealId)}${tampered ? "&tampered=1" : ""}`, { method: "POST", headers: { "content-type": "message/rfc822" }, body: eml });
      if (typeof body.jobId !== "string") throw new Error("cloud Teller: no job id");
      return body.jobId;
    },
    /** The Teller's jobs for a deal, in the shape the deal page shows ("running" until a final step). */
    async jobs(dealId: string, tamperedIds: Set<string> = new Set()): Promise<CloudJob[]> {
      const body = await req(`/jobs?deal=${encodeURIComponent(dealId)}`);
      const jobs = Array.isArray(body.jobs) ? (body.jobs as Array<{ id: string; outcome: string; done: boolean; tx: string | null; steps: unknown[] }>) : [];
      return jobs.map((j) => ({ id: j.id, outcome: j.done ? j.outcome : "running", tx: j.tx, steps: j.steps, tampered: tamperedIds.has(j.id) }));
    },
    /** Liveness, for /desk: the Teller's public health (merchant, scoped key, metrics). */
    async health(): Promise<{ ok: boolean; teller?: string; merchant?: string; metrics?: unknown } | null> {
      try {
        const r = await f(`${base}/healthz`, { signal: AbortSignal.timeout(5_000) });
        return r.ok ? ((await r.json()) as { ok: boolean }) : null;
      } catch {
        return null;
      }
    },
  };
}

export type CloudTeller = ReturnType<typeof cloudTeller>;
