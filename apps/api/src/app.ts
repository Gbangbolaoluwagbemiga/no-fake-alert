import { Hono } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";
import { formatNaira, humanError, reader, type NfaNetwork } from "@nofakealert/sdk";
import { koboToNaira } from "@nofakealert/bank-templates";
import { loadOrCreateKey, signCreditAlert } from "@nofakealert/testbank";
import type { Job } from "@nofakealert/teller";
import { DESK, type Desk } from "./desk";
import { limiter } from "./ratelimit";
import type { Store } from "./store";
import { UNIT, type StellarOps } from "./stellar";

/**
 * Changes one digit of the amount in the signed Subject, after signing: exactly what a
 * fraudster editing a real alert does. The DKIM signature no longer matches (T3).
 */
export function tamperAmount(eml: string): string {
  return eml.replace(/(Subject: TestBank Credit: NGN [0-9,]*?)([0-9])(\.[0-9]{2})/, (_m, a: string, d: string, c: string) => `${a}${(Number(d) + 7) % 10}${c}`);
}

const ADDRESS = /^[GC][A-Z2-7]{55}$/;

export interface Deps {
  relayer?: { addresses: string[]; handle(body: unknown, ip: string): Promise<{ status: number; json: Record<string, unknown> }> };
  net: NfaNetwork;
  desk: Desk;
  store: Store;
  ops: StellarOps;
  corsOrigins: string[];
  faucetUsdc: number;
}

export function buildApp({ net, desk, store, ops, corsOrigins, faucetUsdc, relayer }: Deps) {
  const app = new Hono();
  const read = reader(net);
  const bankKey = loadOrCreateKey();
  const payLimit = limiter(20, 60 * 60_000);
  const faucetIpLimit = limiter(5, 60 * 60_000);
  const faucetAddrLimit = limiter(1, 6 * 60 * 60_000);
  const alertLimit = limiter(30, 60 * 60_000);
  const ip = (c: { req: { header(n: string): string | undefined } }) => c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";

  // Persist each finished job and count outcomes (off-chain stats, labelled as such in the UI).
  desk.teller.on("done", (_id: string, job: Job) => {
    void store.saveJob({ id: job.id, dealId: job.dealId, outcome: job.outcome, tx: job.tx, steps: job.steps });
    void store.incr(`alerts.${job.outcome}`);
    if (job.steps.some((s) => s.step === "dkim" && !s.ok)) void store.incr("alerts.forged_blocked");
    const proved = job.steps.find((s) => s.step === "proved");
    if (proved && proved.step === "proved") void store.incr("prove_ms_total", proved.witnessMs + proved.proveMs), void store.incr("proofs");
  });

  app.use("*", cors({ origin: (o) => (corsOrigins.includes(o) || corsOrigins.includes("*") ? o : null), allowMethods: ["GET", "POST"] }));
  app.onError((e, c) => c.json({ error: humanError(e) }, 500));

  app.get("/healthz", (c) => c.json({ ok: true, desk: { ready: desk.state.ready, adId: desk.state.adId, error: desk.state.error } }));

  /** Public facts about the demo desk: what a taker needs to pay it. */
  app.get("/desk", (c) =>
    c.json({
      name: DESK.name,
      bank: DESK.bank,
      bankId: "TESTBANK",
      accountNumber: DESK.accountNumber,
      last4: DESK.last4,
      merchant: desk.merchant,
      teller: desk.tellerAddress,
      adId: desk.state.adId,
      ready: desk.state.ready,
      tellerMetrics: desk.teller.metrics,
    }),
  );

  /**
   * TestBank "transfer": the buyer pays the desk's TestBank account, so TestBank emails the
   * desk a DKIM-signed credit alert for exactly the deal's amount and reference, which lands
   * in the desk's Teller. With `tamper`, one digit is edited after signing to show a forgery.
   */
  app.post("/testbank/pay", async (c) => {
    const body = z.object({ dealId: z.coerce.bigint(), tamper: z.boolean().default(false) }).safeParse(await c.req.json().catch(() => ({})));
    if (!body.success) return c.json({ error: "dealId is required" }, 400);
    const lim = payLimit(ip(c));
    if (!lim.ok) return c.json({ error: `Too many TestBank transfers. Try again in ${lim.retryAfter}s.` }, 429);
    const deal = await read.deal(body.data.dealId).catch(() => null);
    if (!deal) return c.json({ error: "That deal doesn't exist." }, 404);
    if (deal.merchant !== desk.merchant) return c.json({ error: "TestBank auto-pay only works for the demo desk's deals. For your own ads, use the TestBank page." }, 400);
    if (deal.state !== 0 && deal.state !== 1 && deal.state !== 2) return c.json({ error: "This deal is already settled." }, 409);
    const reference = Buffer.from(deal.reference).subarray(1, 11).toString("ascii");
    let eml = signCreditAlert({ to: DESK.alertAddress, amountKobo: deal.naira_kobo, last4: String(DESK.last4), senderName: "TESTBANK CUSTOMER", narration: reference }, bankKey);
    if (body.data.tamper) eml = tamperAmount(eml);
    const jobId = desk.teller.submit(eml, { dealId: deal.id.toString(), tampered: body.data.tamper });
    void store.incr(body.data.tamper ? "testbank.forged_sent" : "testbank.transfers");
    return c.json({ jobId, amount: formatNaira(deal.naira_kobo), reference, tampered: body.data.tamper });
  });

  /**
   * Signs a TestBank credit alert for any inbox and returns the .eml, for merchants trying
   * their own Teller or the in-browser prover. TestBank's key is a public test key (D-006).
   */
  app.post("/testbank/alert", async (c) => {
    const lim = alertLimit(ip(c));
    if (!lim.ok) return c.json({ error: `Too many alerts. Try again in ${lim.retryAfter}s.` }, 429);
    const b = z.object({
      to: z.string().email().max(64),
      amountKobo: z.coerce.bigint().refine((v) => v > 0n && v < 10_000_000_000n),
      last4: z.string().regex(/^\d{4}$/),
      senderName: z.string().regex(/^[A-Z .'-]{2,40}$/),
      narration: z.string().max(40).regex(/^[^\r\n]*$/),
      tamper: z.boolean().default(false),
    }).safeParse(await c.req.json().catch(() => ({})));
    if (!b.success) return c.json({ error: b.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") }, 400);
    let eml = signCreditAlert({ ...b.data, to: b.data.to.toLowerCase() }, bankKey);
    if (b.data.tamper) eml = tamperAmount(eml);
    return c.json({ eml, amount: `NGN ${koboToNaira(b.data.amountKobo)}` });
  });

  /** Live Teller progress for a deal: in-memory steps first, then stored history. */
  app.get("/deals/:id/jobs", async (c) => {
    const id = c.req.param("id");
    if (!/^\d+$/.test(id)) return c.json({ error: "bad deal id" }, 400);
    const live = desk.teller.jobsForDeal(id).map((j) => ({ id: j.id, outcome: j.steps.length && isFinal(j) ? j.outcome : "running", tx: j.tx, steps: j.steps, tampered: j.hint?.tampered ?? false }));
    const ids = new Set(live.map((j) => j.id));
    const stored = (await store.jobsForDeal(id)).filter((j) => !ids.has(j.id));
    return c.json({ jobs: [...stored, ...live] });
  });

  app.get("/jobs/:id", (c) => {
    const j = desk.teller.job(c.req.param("id"));
    return j ? c.json({ id: j.id, outcome: isFinal(j) ? j.outcome : "running", dealId: j.dealId, tx: j.tx, steps: j.steps }) : c.json({ error: "unknown job" }, 404);
  });

  /** Testnet USDC for trying the market (and XLM via friendbot for G-addresses). */
  app.post("/faucet", async (c) => {
    const b = z.object({ address: z.string().regex(ADDRESS) }).safeParse(await c.req.json().catch(() => ({})));
    if (!b.success) return c.json({ error: "A Stellar address (G… or C…) is required." }, 400);
    const a = faucetAddrLimit(b.data.address);
    const i = faucetIpLimit(ip(c));
    if (!a.ok || !i.ok) return c.json({ error: `Faucet limit reached. Try again in ${Math.max(a.retryAfter, i.retryAfter)}s.` }, 429);
    const amount = BigInt(faucetUsdc) * UNIT;
    try {
      const tx = await ops.sacTransfer(desk.keypair, net.contracts.usdc, b.data.address, amount);
      void store.incr("faucet.usdc", faucetUsdc);
      return c.json({ tx, usdc: faucetUsdc });
    } catch (e) {
      const msg = (e as Error).message;
      return c.json({ error: /trustline|TrustLine/i.test(msg) ? "That G-address has no USDC trustline. Add one, or use a passkey wallet (no trustline needed)." : humanError(e) }, 502);
    }
  });

  /** Fee sponsorship for passkey smart accounts (Smart Account Kit relayer protocol). T22. */
  app.post("/relayer", async (c) => {
    if (!relayer) return c.json({ success: false, error: "UNAUTHORIZED", message: "Relayer disabled." }, 503);
    const r = await relayer.handle(await c.req.json().catch(() => null), ip(c));
    if (r.json.success) void store.incr("relayer.sponsored");
    return c.json(r.json, r.status as 200);
  });

  /** Off-chain counters: forged alerts blocked before reaching the chain, proving times. */
  app.get("/stats/offchain", async (c) => {
    const k = await store.counters();
    const proofs = k["proofs"] ?? 0;
    return c.json({
      forgedBlocked: k["alerts.forged_blocked"] ?? 0,
      released: k["alerts.released"] ?? 0,
      held: k["alerts.held"] ?? 0,
      proofs,
      avgProveMs: proofs ? Math.round((k["prove_ms_total"] ?? 0) / proofs) : null,
      faucetUsdc: k["faucet.usdc"] ?? 0,
      note: "Counted by the hosted Teller and API, not on-chain. Failed proofs never reach the chain.",
    });
  });

  return app;
}

function isFinal(j: Job) {
  const last = j.steps[j.steps.length - 1];
  return !!last && ["submitted", "held", "rejected", "failed"].includes(last.step);
}
