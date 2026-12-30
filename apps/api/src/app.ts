import { Hono } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";
import { CCTP_TESTNET, checkCctpForRecipient, fetchCctpAttestation, formatNaira, humanError, reader, type CctpSource, type NfaNetwork } from "@nofakealert/sdk";
import { sentHash } from "@nofakealert/teller";
import { koboToNaira } from "@nofakealert/bank-templates";
import { loadOrCreateKey, signCreditAlert, signDebitAlert, tamperAmount } from "@nofakealert/testbank";
import { TestbankError, testbankAccounts, type TestbankAccounts } from "./testbank-accounts";
import { commitments } from "@nofakealert/prover";
import { createHash } from "node:crypto";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import { clients, findDealEvent } from "@nofakealert/sdk";
import type { Job } from "@nofakealert/teller";
import { DESK, type Desk } from "./desk";
import { CLOUD_DESK, type CloudTeller } from "./cloud-teller";
import { errMsg } from "./err";
import type { Fund } from "./fund";
import { SELL, type SellDesk } from "./sell";
import type { RateService } from "./rate";
import type { PushService } from "./push";
import { kycRoutes } from "./kyc-routes";
import type { Kyc } from "./kyc";
import { limiter } from "./ratelimit";
import type { Store } from "./store";
import type { PlatformService } from "./platforms";
import { originStats } from "./origin";
import { receipts } from "./receipts";
import { UNIT, type StellarOps } from "./stellar";
import { telegramRoutes, type TelegramService } from "./telegram";

/** Re-exported: the API's forged-alert button and the TestBank CLI share one definition (T3). */
export { tamperAmount };

const ADDRESS = /^[GC][A-Z2-7]{55}$/;

export interface Deps {
  indexer?: { indexed: number; caughtUp: boolean; lastLedger: number; error: string | null };
  relayer?: {
    addresses: string[];
    handle(body: unknown, ip: string): Promise<{ status: number; json: Record<string, unknown> }>;
    mintAndForward?(message: string, attestation: string): Promise<string>;
  };
  net: NfaNetwork;
  desk: Desk;
  sell?: SellDesk;
  rate?: RateService;
  push?: PushService;
  fund?: Fund;
  kyc?: Kyc;
  /** HMAC key for Didit webhooks (X-Signature-V2). */
  diditWebhookSecret?: string;
  store: Store;
  ops: StellarOps;
  corsOrigins: string[];
  faucetUsdc: number;
  /** Platform integration API (/v1): order reads and webhooks for nfa-attest. */
  platforms?: PlatformService;
  /** Two fictional demo platforms (/demo/platforms). */
  /** The cloud desk: a merchant whose Teller runs as its own service (cloud-teller.ts). */
  cloud?: CloudTeller;
  /** The TestBank ledger; shared with the demo platforms so one account has one queue. */
  tb?: TestbankAccounts;
  demoPlatforms?: { routes(): Hono; state: { ready: boolean; webhooks: boolean }; keys: Record<"a" | "b", { publicKey(): string }> };
  /** The shared Telegram bot (telegram.ts); `bot()` is its username once it is up. */
  telegram?: { service: TelegramService; bot(): string | null };
}

export function buildApp({ net, desk, sell, rate, push, fund, kyc, diditWebhookSecret, store, ops, corsOrigins, faucetUsdc, relayer, indexer, platforms, demoPlatforms, telegram, cloud, tb: tbDep }: Deps) {
  const app = new Hono();
  const read = reader(net);
  const bankKey = loadOrCreateKey();
  const payLimit = limiter(20, 60 * 60_000);
  // Per IP: enough for a judge to run the whole browser suite twice in an hour (about 5 top-ups a run).
  // The per-address limit still caps any one wallet at one top-up every 6 hours.
  const faucetIpLimit = limiter(20, 60 * 60_000);
  const faucetAddrLimit = limiter(1, 6 * 60 * 60_000);
  const alertLimit = limiter(30, 60 * 60_000);
  const ip = (c: { req: { header(n: string): string | undefined } }) => c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  const tb = tbDep ?? testbankAccounts(store);
  const tbOpenLimit = limiter(20, 60 * 60_000);
  const tbFaucetLimit = limiter(30, 60 * 60_000);
  const tbToken = z.string().regex(/^[0-9a-f]{48}$/, "Open a TestBank account first.");
  /** TestBank's refusals (no account, insufficient funds) as the bank would word them. */
  const tbFail = (c: { json(b: unknown, s: number): Response }, e: unknown) =>
    e instanceof TestbankError ? c.json({ error: e.message }, e.status) : c.json({ error: (e as Error).message ?? String(e) }, 500);

  // Persist each finished job and count outcomes (off-chain stats, labelled as such in the UI).
  desk.teller.on("done", (_id: string, job: Job) => {
    void store.saveJob({ id: job.id, dealId: job.dealId, outcome: job.outcome, tx: job.tx, steps: job.steps });
    if (job.retryInMs === undefined) void store.incr(`alerts.${job.outcome}`);
    if (job.steps.some((s) => s.step === "dkim" && !s.ok)) void store.incr("alerts.forged_blocked");
    const proved = job.steps.find((s) => s.step === "proved");
    if (proved && proved.step === "proved") void store.incr("prove_ms_total", proved.witnessMs + proved.proveMs), void store.incr("proofs");
  });

  app.use("*", cors({ origin: (o) => (corsOrigins.includes(o) || corsOrigins.includes("*") ? o : null), allowMethods: ["GET", "POST"] }));
  app.onError((e, c) => c.json({ error: humanError(e) }, 500));

  app.get("/healthz", (c) => c.json({ ok: true, desk: { ready: desk.state.ready, adId: desk.state.adId, eurcAdId: desk.state.eurcAdId, eurcError: desk.state.eurcError, error: desk.state.error }, sell: sell ? { ready: sell.state.ready, adId: sell.state.adId, error: sell.state.error } : null, indexer: indexer ?? null }));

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
      eurcAdId: desk.state.eurcAdId,
      ready: desk.state.ready,
      tellerMetrics: desk.teller.metrics,
      // What a platform puts in an nfa-attest order to have this desk paid (public; also in its ads).
      recipient: desk.recipient,
      arbiter: desk.arbiter.publicKey(),
      cloud: cloud ? { name: CLOUD_DESK.name, adId: cloud.adId, last4: CLOUD_DESK.last4, accountNumber: CLOUD_DESK.accountNumber } : null,
    }),
  );

  /** The cloud desk's Teller, read live from its own service: proof that it runs outside this server. */
  app.get("/desk/cloud", async (c) => {
    if (!cloud) return c.json({ error: "No cloud desk on this server." }, 404);
    const h = await cloud.health();
    return c.json({ adId: cloud.adId, name: CLOUD_DESK.name, online: !!h?.ok, teller: h?.teller ?? null, merchant: h?.merchant ?? null, metrics: h?.metrics ?? null });
  });

  /**
   * TestBank accounts (testbank-accounts.ts): open one, top it up with test naira, see the
   * balance and history. Payments below debit it; no balance, no transfer, no alert.
   */
  app.post("/testbank/accounts", async (c) => {
    const lim = tbOpenLimit(ip(c));
    if (!lim.ok) return c.json({ error: `Too many new accounts. Try again in ${lim.retryAfter}s.` }, 429);
    const own = z.object({ owner: z.string().regex(/^[GC][A-Z2-7]{55}$/).optional() }).safeParse(await c.req.json().catch(() => ({})));
    const name = own.success && own.data.owner ? (await kyc?.get(own.data.owner).catch(() => null))?.name : undefined;
    return c.json(await tb.open(name ?? "TESTBANK CUSTOMER"));
  });
  app.post("/testbank/accounts/me", async (c) => {
    const b = z.object({ token: tbToken }).safeParse(await c.req.json().catch(() => ({})));
    if (!b.success) return c.json({ error: "Open a TestBank account first." }, 404);
    try { return c.json({ account: await tb.get(b.data.token) }); } catch (e) { return tbFail(c, e); }
  });
  app.post("/testbank/accounts/faucet", async (c) => {
    const lim = tbFaucetLimit(ip(c));
    if (!lim.ok) return c.json({ error: `Too many top-ups. Try again in ${lim.retryAfter}s.` }, 429);
    const b = z.object({ token: tbToken }).safeParse(await c.req.json().catch(() => ({})));
    if (!b.success) return c.json({ error: "Open a TestBank account first." }, 404);
    try { return c.json({ account: await tb.faucet(b.data.token) }); } catch (e) { return tbFail(c, e); }
  });

  /**
   * TestBank "transfer": the buyer pays the desk's TestBank account, so TestBank emails the
   * desk a DKIM-signed credit alert for exactly the deal's amount and reference, which lands
   * in the desk's Teller. With `tamper`, one digit is edited after signing to show a forgery.
   */
  app.post("/testbank/pay", async (c) => {
    const body = z.object({ dealId: z.coerce.bigint(), tamper: z.boolean().default(false), fromAccount: z.enum(["own", "other"]).default("own"), token: tbToken.optional() }).safeParse(await c.req.json().catch(() => ({})));
    if (!body.success) return c.json({ error: "dealId is required" }, 400);
    const lim = payLimit(ip(c));
    if (!lim.ok) return c.json({ error: `Too many TestBank transfers. Try again in ${lim.retryAfter}s.` }, 429);
    const deal = await read.deal(body.data.dealId).catch(() => null);
    if (!deal) return c.json({ error: "That deal doesn't exist." }, 404);
    const onCloud = !!cloud && deal.ad_id === cloud.adId;
    if (deal.merchant !== desk.merchant && !onCloud) return c.json({ error: "TestBank auto-pay only works for the demo desks' deals. For your own ads, use the TestBank page." }, 400);
    if (deal.state !== 0 && deal.state !== 1 && deal.state !== 2) return c.json({ error: "This deal is already settled." }, 409);
    const reference = Buffer.from(deal.reference).subarray(1, 11).toString("ascii");
    // "own": the payer's own account (their verified name, if they have one). "other": a
    // different account holder pays, as in a stolen-account scam; Teller holds it if the
    // buyer has a verified name (T19).
    const own = await kyc?.get(deal.payer).catch(() => null);
    const senderName = body.data.fromAccount === "other" ? "BOLA JOHNSON" : own?.name ?? "TESTBANK CUSTOMER";
    const to = onCloud ? CLOUD_DESK : DESK;
    const send = async () => {
      let eml = signCreditAlert({ to: to.alertAddress, amountKobo: deal.naira_kobo, last4: String(to.last4), senderName, narration: reference }, bankKey);
      if (body.data.tamper) eml = tamperAmount(eml);
      // The cloud desk's Teller is another service: the alert goes to its HTTP inbox, as mail would.
      if (onCloud) {
        const id = await cloud!.deliver(eml, deal.id.toString(), body.data.tamper);
        if (body.data.tamper) await store.setKv(`cloud.tampered.${id}`, "1");
        return id;
      }
      return desk.teller.submit(eml, { dealId: deal.id.toString(), tampered: body.data.tamper });
    };
    // A forged alert moves no money (that's the point of the scam). A real one is a transfer
    // from the payer's TestBank account: no balance, no alert.
    let jobId: string;
    let balanceKobo: string | undefined;
    if (body.data.tamper) {
      try { jobId = await send(); } catch (e) { return c.json({ error: `The merchant's Teller didn't take the alert: ${errMsg(e, 160)}` }, 502); }
    }
    else {
      if (!body.data.token) return c.json({ error: "Open a TestBank account and get test naira first." }, 402);
      try {
        const r = await tb.transfer(body.data.token, deal.naira_kobo, `Deal #${deal.id} · ${reference} · to ${to.name}`, send);
        jobId = r.result; balanceKobo = r.account.balanceKobo;
      } catch (e) { return tbFail(c, e); }
    }
    void store.incr(body.data.tamper ? "testbank.forged_sent" : "testbank.transfers");
    return c.json({ jobId, amount: formatNaira(deal.naira_kobo), reference, tampered: body.data.tamper, ...(balanceKobo ? { balanceKobo } : {}) });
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
      // Debit alerts (for a payer proving they paid): who was paid, as the bank prints it (T31).
      kind: z.enum(["credit", "debit"]).default("credit"),
      recipientLast4: z.string().regex(/^\d{4}$/).optional(),
      recipientName: z.string().regex(/^[A-Z .'-]{2,40}$/).optional(),
    }).safeParse(await c.req.json().catch(() => ({})));
    if (!b.success) return c.json({ error: b.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") }, 400);
    const d = b.data;
    if (d.kind === "debit" && (!d.recipientLast4 || !d.recipientName)) return c.json({ error: "A debit alert needs recipientLast4 and recipientName." }, 400);
    let eml =
      d.kind === "debit"
        ? signDebitAlert({ to: d.to.toLowerCase(), amountKobo: d.amountKobo, last4: d.last4, recipientLast4: d.recipientLast4!, recipientName: d.recipientName!, narration: d.narration }, bankKey).eml
        : signCreditAlert({ to: d.to.toLowerCase(), amountKobo: d.amountKobo, last4: d.last4, senderName: d.senderName, narration: d.narration }, bankKey);
    if (d.tamper) eml = tamperAmount(eml);
    return c.json({ eml, amount: `NGN ${koboToNaira(d.amountKobo)}` });
  });

  /** Live Teller progress for a deal: in-memory steps first, then stored history. */
  app.get("/deals/:id/jobs", async (c) => {
    const id = c.req.param("id");
    if (!/^\d+$/.test(id)) return c.json({ error: "bad deal id" }, 400);
    if (cloud) {
      const d = await read.deal(BigInt(id)).catch(() => null);
      if (d && d.ad_id === cloud.adId) {
        try {
          const jobs = await cloud.jobs(id);
          const tampered = await Promise.all(jobs.map((j) => store.getKv(`cloud.tampered.${j.id}`)));
          return c.json({ jobs: jobs.map((j, i) => ({ ...j, tampered: tampered[i] === "1" })) });
        } catch (e) {
          return c.json({ jobs: [], error: `Couldn't reach the merchant's Teller: ${errMsg(e, 160)}` });
        }
      }
    }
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

  /**
   * Claims a Circle CCTP transfer to Stellar for a merchant (deposit from another chain).
   * Circle's signed message fixes the recipient, so this endpoint only pays the fee, and only
   * after checking the message is bound for Stellar, routed through Circle's forwarder and
   * addressed to `recipient`. Not ready yet -> 202; the web app polls.
   */
  const cctpLimit = limiter(10, 60 * 60_000);
  app.post("/cctp/claim", async (c) => {
    if (!relayer?.mintAndForward) return c.json({ error: "CCTP claims aren't enabled here." }, 503);
    const b = z.object({
      source: z.enum(Object.keys(CCTP_TESTNET.sources) as [CctpSource, ...CctpSource[]]),
      burnTx: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
      recipient: z.string().regex(ADDRESS),
    }).safeParse(await c.req.json().catch(() => ({})));
    if (!b.success) return c.json({ error: "Send { source, burnTx (0x… 32-byte hash), recipient (G… or C…) }." }, 400);
    let att: { message: string; attestation: string };
    try {
      att = await fetchCctpAttestation(CCTP_TESTNET.sources[b.data.source].domain, b.data.burnTx, { timeoutMs: 0 });
    } catch (e) {
      return c.json({ pending: true, message: (e as Error).message }, 202);
    }
    let amount: bigint;
    try { amount = checkCctpForRecipient(att.message, b.data.recipient).amount; }
    catch (e) { return c.json({ error: (e as Error).message }, 400); }
    const lim = cctpLimit(ip(c));
    if (!lim.ok) return c.json({ error: `Too many claims. Try again in ${lim.retryAfter}s.` }, 429);
    const tx = await relayer.mintAndForward(att.message, att.attestation);
    return c.json({ tx, usdc: Number(amount) / 1e6 });
  });

  /** Fee sponsorship for passkey smart accounts (Smart Account Kit relayer protocol). T22. */
  app.post("/relayer", async (c) => {
    if (!relayer) return c.json({ success: false, error: "UNAUTHORIZED", message: "Relayer disabled." }, 503);
    const r = await relayer.handle(await c.req.json().catch(() => null), ip(c));
    if (r.json.success) void store.incr("relayer.sponsored");
    return c.json(r.json, r.status as 200);
  });

  /**
   * TestBank debit alert for the payer's own inbox: proof that the payer sent the money and to
   * whom (recipient last 4 from the deal). Used for payer protection (claim_paid). The session
   * ID is returned so the payer can reveal it to an arbiter later; only its hash goes on-chain.
   */
  app.post("/testbank/debit", async (c) => {
    const lim = alertLimit(ip(c));
    if (!lim.ok) return c.json({ error: `Too many alerts. Try again in ${lim.retryAfter}s.` }, 429);
    const b = z.object({ dealId: z.coerce.bigint(), payerInbox: z.string().email().max(64).default("you@payer.testbank.nfa") }).safeParse(await c.req.json().catch(() => ({})));
    if (!b.success) return c.json({ error: "dealId is required" }, 400);
    const deal = await read.deal(b.data.dealId).catch(() => null);
    if (!deal) return c.json({ error: "That deal doesn't exist." }, 404);
    if (deal.state !== 0) return c.json({ error: "Payer protection is for deals still waiting for payment." }, 409);
    const reference = Buffer.from(deal.reference).subarray(1, 11).toString("ascii");
    const { eml, sessionId } = signDebitAlert({
      to: b.data.payerInbox.toLowerCase(),
      amountKobo: deal.naira_kobo,
      last4: "2468",
      recipientLast4: String(deal.recipient.last4).padStart(4, "0"),
      recipientName: deal.merchant === desk.merchant ? DESK.name : "ACCOUNT HOLDER",
      narration: reference,
    }, bankKey);
    void store.incr("testbank.debits");
    return c.json({ eml, sessionId, payerInbox: b.data.payerInbox.toLowerCase() });
  });

  /**
   * Evidence: the bundle stays off-chain here; its SHA-256 is what a party submits on-chain
   * with submit_evidence. A payer's bundle may reveal the debit's session ID, which the
   * arbiter checks against the session_id_hash the debit proof put on-chain (T15).
   */
  app.post("/evidence", async (c) => {
    const lim = alertLimit(ip(c));
    if (!lim.ok) return c.json({ error: `Too many requests. Try again in ${lim.retryAfter}s.` }, 429);
    const b = z.object({
      dealId: z.string().regex(/^\d+$/),
      by: z.enum(["payer", "locker"]),
      note: z.string().max(1000).default(""),
      sessionId: z.string().regex(/^\d{30}$/).optional(),
    }).safeParse(await c.req.json().catch(() => ({})));
    if (!b.success) return c.json({ error: b.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") }, 400);
    const body = { dealId: b.data.dealId, by: b.data.by, note: b.data.note, ...(b.data.sessionId ? { sessionId: b.data.sessionId } : {}), at: new Date().toISOString() };
    const hash = createHash("sha256").update(JSON.stringify(body)).digest("hex");
    await store.putEvidence({ hash, dealId: b.data.dealId, by: b.data.by, body });
    return c.json({ hash });
  });

  /** Evidence bundles for a deal, each with the session-ID check against the on-chain debit proof. */
  app.get("/evidence/:dealId", async (c) => {
    const id = c.req.param("dealId");
    if (!/^\d+$/.test(id)) return c.json({ error: "bad deal id" }, 400);
    const deal = await read.deal(BigInt(id)).catch(() => null);
    const claimed = deal && deal.paid_claimed_at > 0n ? await findDealEvent(BigInt(id), "paid_claimed", Number(deal.paid_claimed_at), net) : null;
    const onchain = claimed ? Buffer.from(claimed.value.session_id_hash as Uint8Array).toString("hex") : null;
    const bundles = (await store.evidence(id)).map((e) => {
      const sid = (e.body as { sessionId?: string }).sessionId;
      const revealed = sid ? commitments.sessionId(sid).toString(16).padStart(64, "0") : null;
      return { ...e, sessionCheck: sid && onchain ? (revealed === onchain ? "match" : "mismatch") : null };
    });
    return c.json({ sessionIdHashOnChain: onchain, bundles });
  });

  /** The hosted demo arbiter. Anyone can view; rulings only on disputes assigned to it. */
  app.get("/arbiter", async (c) => c.json({ demoArbiter: desk.arbiter.publicKey(), note: "Testnet demo arbiter hosted by the API. Real arbiters sign with their own keys." }));

  const ruleLimit = limiter(20, 60 * 60_000);
  app.post("/arbiter/rule", async (c) => {
    const lim = ruleLimit(ip(c));
    if (!lim.ok) return c.json({ error: `Too many rulings. Try again in ${lim.retryAfter}s.` }, 429);
    const b = z.object({ dealId: z.coerce.bigint(), winner: z.enum(["payer", "locker"]) }).safeParse(await c.req.json().catch(() => ({})));
    if (!b.success) return c.json({ error: "dealId and winner are required" }, 400);
    const d = await read.dispute(b.data.dealId).catch(() => null);
    if (!d) return c.json({ error: "No dispute for that deal." }, 404);
    if (d.arbiter !== desk.arbiter.publicKey()) return c.json({ error: "This dispute isn't assigned to the demo arbiter." }, 403);
    const { arbitration } = clients(net, { publicKey: desk.arbiter.publicKey(), ...basicNodeSigner(desk.arbiter, net.networkPassphrase) });
    try {
      const sent = await ops.submit(desk.arbiter.publicKey(), () => arbitration.rule({ deal_id: b.data.dealId, winner: b.data.winner === "payer" ? 0 : 1 }));
      void store.incr(`rulings.${b.data.winner}`);
      return c.json({ tx: sentHash(sent) });
    } catch (e) {
      return c.json({ error: humanError(e, "arbitration") }, 400);
    }
  });

  /** KYC for the stolen-account name match (T19): mock and Didit (src/kyc-routes.ts). */
  app.route("/kyc", kycRoutes(kyc, diditWebhookSecret));

  /** Naira Match Fund demo (contracts/nfa-match-fund): the live campaign and the demo school's bank details. */
  /** Web Push: the public VAPID key, and per-deal subscriptions. */
  app.get("/push/key", (c) => (push ? c.json({ publicKey: push.publicKey }) : c.json({ error: "Push isn't enabled here." }, 503)));
  const subLimit = limiter(30, 60 * 60_000);
  app.post("/push/subscribe", async (c) => {
    if (!push) return c.json({ error: "Push isn't enabled here." }, 503);
    if (!subLimit(ip(c)).ok) return c.json({ error: "Too many subscriptions. Try again later." }, 429);
    const b = z.object({
      dealId: z.string().regex(/^\d+$/),
      subscription: z.object({ endpoint: z.string().url().startsWith("https://").max(1000), keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }) }),
    }).safeParse(await c.req.json().catch(() => ({})));
    if (!b.success) return c.json({ error: "A deal id and a push subscription are required." }, 400);
    await push.subscribe(b.data.dealId, b.data.subscription);
    return c.json({ ok: true });
  });

  /** Indicative naira rate (CBN official), display only and never used on-chain. */
  app.get("/rate", (c) => {
    const r = rate?.get();
    return r ? c.json({ ...r, indicative: true }) : c.json({ error: "The indicative rate isn't available right now." }, 503);
  });

  /** The desk's buy-USDC side: what a seller needs to know before locking USDC. */
  app.get("/sell", (c) => (sell ? c.json({ ready: sell.state.ready, adId: sell.state.adId, error: sell.state.error, rateKobo: SELL.rateKobo.toString(), payerLast4: SELL.payerLast4, inboxDomain: "user.testbank.nfa" }) : c.json({ error: "The sell desk isn't running here." }, 503)));

  /**
   * Progress of the desk paying a sell deal, plus the TestBank credit alert sent to the
   * seller's demo inbox. It is fictional TestBank mail (public test key, D-006); proving it
   * also needs the seller's own salt, which never leaves their browser.
   */
  app.get("/sell/:id", (c) => {
    if (!sell) return c.json({ error: "The sell desk isn't running here." }, 503);
    const id = c.req.param("id");
    if (!/^\d+$/.test(id)) return c.json({ error: "bad deal id" }, 400);
    const j = sell.job(id);
    return c.json(j ? { outcome: j.outcome, steps: j.steps, creditEml: j.creditEml ?? null, error: j.error ?? null } : { outcome: "waiting", steps: [], creditEml: null, error: null });
  });

  const nudgeLimit = limiter(60, 60 * 60_000);
  /** Asks the desk to pay now rather than at its next poll. Idempotent: a deal is paid once. */
  app.post("/sell/:id/nudge", async (c) => {
    if (!sell) return c.json({ error: "The sell desk isn't running here." }, 503);
    if (!nudgeLimit(ip(c)).ok) return c.json({ error: "Too many requests." }, 429);
    void sell.nudge().catch(() => undefined);
    return c.json({ ok: true });
  });

  app.get("/fund", (c) => (fund ? c.json(fund.info()) : c.json({ error: "The match fund demo isn't running here." }, 503)));

  /**
   * TestBank "transfers" the pledged naira to the demo school; the school's Teller proves the
   * credit alert and settles the pledge on-chain. Rate-limited like the other alert endpoints.
   */
  const donateLimit = limiter(12, 60 * 60_000);
  app.post("/fund/donate", async (c) => {
    if (!fund) return c.json({ error: "The match fund demo isn't running here." }, 503);
    const lim = donateLimit(ip(c));
    if (!lim.ok) return c.json({ error: `Too many donations. Try again in ${lim.retryAfter}s.` }, 429);
    const b = z.object({ pledgeId: z.coerce.bigint(), token: tbToken }).safeParse(await c.req.json().catch(() => ({})));
    if (!b.success) return c.json({ error: "pledgeId and a TestBank account are required: open one and get test naira first." }, 400);
    try {
      const amount = await fund.amountOf(b.data.pledgeId);
      const { account, result } = await tb.transfer(b.data.token, amount, `Pledge #${b.data.pledgeId} · to IKORODU COMMUNITY SCHOOL`, () => fund.donate(b.data.pledgeId));
      void store.incr("fund.donations");
      return c.json({ ...result, balanceKobo: account.balanceKobo });
    } catch (e) {
      if (e instanceof TestbankError) return tbFail(c, e);
      return c.json({ error: humanError(e, net.contracts.matchFund) }, 400);
    }
  });

  /** Indexed contract events (see indexer.ts). */
  app.get("/events", async (c) => {
    const q = c.req.query();
    return c.json({ events: await store.events({ ...(q.dealId ? { dealId: q.dealId } : {}), ...(q.contract ? { contract: q.contract } : {}), ...(q.topic ? { topic: q.topic } : {}), limit: Math.min(Number(q.limit ?? 100), 500) }) });
  });
  app.get("/registry/changelog", async (c) => c.json({ events: await store.events({ contract: "registry", limit: 200 }) }));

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
      receipts: k["receipts"] ?? 0,
      note: "Counted by the hosted Teller and API, not on-chain. Failed proofs never reach the chain.",
    });
  });

  /** Activity split by who made it: our own addresses vs everyone else (honest traction). */
  const origin = originStats(net, store, {
    [desk.merchant]: "hosted demo desk (merchant)",
    [desk.tellerAddress]: "hosted demo desk (Teller key)",
    [desk.arbiter.publicKey()]: "hosted demo arbiter",
    ...(fund ? { [fund.info().sponsor]: "match fund demo sponsor", [fund.info().school.address]: "match fund demo school" } : {}),
    ...(demoPlatforms ? { [demoPlatforms.keys.a.publicKey()]: "Demo Platform A (fictional)", [demoPlatforms.keys.b.publicKey()]: "Demo Platform B (fictional)" } : {}),
    ...Object.fromEntries((relayer?.addresses ?? []).map((a) => [a, "fee relayer"])),
  });
  app.get("/stats/origin", async (c) => c.json(await origin()));

  app.route("/receipts", receipts({ net, store, ip }));
  if (platforms) app.route("/v1", platforms.routes());
  if (demoPlatforms) app.route("/demo/platforms", demoPlatforms.routes());
  if (telegram) app.route("/telegram", telegramRoutes(telegram.service, telegram.bot, limiter(30, 60 * 60_000), ip));

  return app;
}

function isFinal(j: Job) {
  const last = j.steps[j.steps.length - 1];
  return !!last && ["submitted", "held", "rejected", "failed"].includes(last.step);
}
