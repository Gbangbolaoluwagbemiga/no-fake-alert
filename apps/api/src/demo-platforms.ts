import { createHmac, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { Hono } from "hono";
import { z } from "zod";
import { Keypair } from "@stellar/stellar-sdk";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import type { CompiledCircuit, InputMap } from "@noir-lang/noir_js";
import { TESTBANK_CREDIT } from "@nofakealert/bank-templates";
import { buildCreditInputs, modulusFromKey } from "@nofakealert/prover";
import { clients, reader, resultOrThrow, formatNaira, humanError, orderIdFor, orders, openOrder, submitOrderProof, cancelOrder, verifyWebhook, webhookRegistration, type NfaNetwork, type OrderRequest, type OrderView, type WebhookEvent } from "@nofakealert/sdk";
import { nativeProver } from "@nofakealert/teller";
import { loadOrCreateKey, signCreditAlert, tamperAmount } from "@nofakealert/testbank";
import { CLOUD_DESK, type CloudTeller } from "./cloud-teller";
import { DESK, type Desk, type Log } from "./desk";
import type { AppEnv } from "./env";
import { OWN_ORDER_SECS, ownBankCircuits, ownOrderBody, ownProofBody, type OwnBank } from "./own-orders";
import { jsonSafe, type PlatformService } from "./platforms";
import { limiter } from "./ratelimit";
import { retrying, serial } from "./serial";
import type { StellarOps } from "./stellar";
import { TestbankError, type TestbankAccounts } from "./testbank-accounts";

/**
 * Two FICTIONAL P2P platforms, to show the integration end to end. They stand for no real
 * company. Each has its own Stellar key (derived from the desk key, testnet only), opens
 * orders on nfa-attest for the hosted desk merchant, registers a webhook with the NFA API
 * like any platform would, and "releases" from its own (simulated, off-chain) escrow when a
 * correctly signed payment_verified webhook arrives.
 *
 * Orders can name either of two merchants, both fictional TestBank desks: the demo desk, whose
 * Teller runs inside this server, or the cloud desk, whose Teller is its own service (D-040) and
 * proves any platform's orders for it, as a real merchant's would. A genuine payment is a
 * transfer from the buyer's TestBank account; a forged alert moves no money. A visitor can also
 * name their own real bank account as the merchant and prove its alert themselves (own-orders.ts).
 */
export const DEMO_PLATFORMS = {
  a: { name: "Demo Platform A", note: "fictional P2P platform" },
  b: { name: "Demo Platform B", note: "fictional P2P platform" },
} as const;
export type DemoPlatformId = keyof typeof DEMO_PLATFORMS;
export type DemoMerchantId = "desk" | "cloud";

/** The cloud Teller files a platform order's alerts under this tag (its /inbox and /jobs). */
export const cloudOrderTag = (orderId: string) => `order-${orderId}`;

interface DemoOrder {
  platform: DemoPlatformId;
  merchant: DemoMerchantId | "own";
  orderId: string;
  createdAt: number;
  /** The signed alert, kept only for the "reuse" demo; TestBank alerts are fictional test data. */
  eml?: string;
  /**
   * Every email the merchant's inbox received for this order, with the Teller job reading it. The
   * page shows them so a visitor can see what a payment is judged on. Fictional TestBank mail only.
   */
  emails: Array<{ jobId: string; tampered: boolean; eml: string }>;
  /** Teller jobs for this order's alerts, forged ones included. */
  jobIds: string[];
  /** Job ids of forged alerts, for the cloud Teller (which doesn't echo the hint back). */
  tampered?: string[];
  /** Signed webhook deliveries this platform received for the order. */
  webhooks: Array<{ received: number; type: string; signatureValid: boolean }>;
  released?: number;
  reuse?: { otherPlatform: DemoPlatformId; otherOrderId: string; refused: boolean; reason: string; cancelTx: string | null };
}

const derived = (secret: string, label: string) => Keypair.fromRawEd25519Seed(createHmac("sha256", secret).update(label).digest());

export async function startDemoPlatforms(o: { env: AppEnv; net: NfaNetwork; ops: StellarOps; log: Log; desk: Desk; platforms: PlatformService; publicUrl?: string; tb?: TestbankAccounts; cloud?: CloudTeller }) {
  const { env, net, desk, log } = o;
  const keys: Record<DemoPlatformId, Keypair> = { a: derived(env.DEMO_MERCHANT_SECRET, "nfa-demo-platform-a"), b: derived(env.DEMO_MERCHANT_SECRET, "nfa-demo-platform-b") };
  const signerOf = (p: DemoPlatformId) => ({ publicKey: keys[p].publicKey(), ...basicNodeSigner(keys[p], net.networkPassphrase) });
  const secrets: Partial<Record<DemoPlatformId, string>> = {};
  const book = new Map<string, DemoOrder>();
  const read = orders(net);
  const bankKey = loadOrCreateKey();
  const state = { ready: false, webhooks: false, error: null as string | null };
  // The cloud desk's public recipient, read from its ad on-chain: this server holds none of its salts.
  const cloudRecipient = o.cloud
    ? await reader(net).ad(o.cloud.adId).then((ad) => ({ bankId: String(ad.recipient.bank_id), emailHash: Buffer.from(ad.recipient.email_hash).toString("hex"), last4: ad.recipient.last4 }))
      .catch((e) => { log("cloud desk recipient unavailable", { error: (e as Error).message }); return null; })
    : null;
  const recipientOf = (m: DemoMerchantId) => (m === "cloud" && cloudRecipient ? cloudRecipient : desk.recipient);

  for (const p of ["a", "b"] as const) await o.ops.ensureFunded(keys[p].publicKey());

  // Register each platform's webhook exactly as an outside platform would: signed with its key.
  if (o.publicUrl) {
    for (const p of ["a", "b"] as const) {
      const r = await o.platforms.register(webhookRegistration(keys[p], `${o.publicUrl}/demo/platforms/${p}/webhook`));
      if (r.ok) secrets[p] = r.secret;
      else log("demo platform webhook not registered", { platform: p, reason: r.reason });
    }
    state.webhooks = !!(secrets.a && secrets.b);
  }
  state.ready = true;
  log("demo platforms ready", { a: keys.a.publicKey(), b: keys.b.publicKey(), webhooks: state.webhooks });

  const other = (p: DemoPlatformId): DemoPlatformId => (p === "a" ? "b" : "a");
  const json = jsonSafe;
  const terms = (m: DemoMerchantId, amountKobo: bigint, addOffset: boolean) => {
    const r = recipientOf(m);
    return { bankId: r.bankId, recipientEmailHash: r.emailHash, recipientLast4: r.last4, amountKobo, addOffset, expiresIn: 1800 };
  };

  /** One transaction at a time per platform key: visitors who act at the same moment would collide on it. */
  const send = <T,>(p: DemoPlatformId, fn: () => Promise<T>) => serial(keys[p].publicKey(), () => retrying(fn));
  async function openOnChain(p: DemoPlatformId, orderId: string, t: Omit<OrderRequest, "orderId">): Promise<OrderView> {
    let tried = false;
    return send(p, async () => {
      // A send that timed out may still have landed; opening the same id again would be refused.
      const landed = tried ? await read.get(keys[p].publicKey(), orderId).catch(() => null) : null;
      tried = true;
      return landed ?? (await openOrder({ net, signer: signerOf(p) }, { orderId, ...t })).order;
    });
  }

  /** Opens a new order on platform `p` for merchant `m`. */
  async function open(p: DemoPlatformId, amountKobo: bigint, addOffset = true, m: DemoMerchantId = "desk"): Promise<OrderView> {
    const orderId = await orderIdFor(`${p}-${Date.now()}-${randomBytes(4).toString("hex")}`);
    const order = await openOnChain(p, orderId, terms(m, amountKobo, addOffset));
    book.set(orderId, { platform: p, merchant: m, orderId, createdAt: Date.now(), emails: [], jobIds: [], webhooks: [] });
    return order;
  }

  /**
   * Reuse attempt: the same genuine alert, freshly proven, offered for an order on the other
   * platform for the same amount. The contract refuses it (AlreadyUsed, #110) because the
   * alert's nullifier was spent by the first order. Simulated, so nothing is paid for a refusal.
   */
  async function reuse(d: DemoOrder, first: OrderView) {
    if (!d.eml) throw new Error("This order wasn't paid through the demo.");
    if (d.merchant !== "desk") throw new Error("The reuse demo runs on the demo desk's orders.");
    const p2 = other(d.platform);
    const o2 = await open(p2, first.amount_kobo, false);
    const { inputs } = buildCreditInputs(d.eml, TESTBANK_CREDIT, modulusFromKey(readFileSync(env.BANK_KEY_PEM, "utf8")), desk.salts);
    const circuit = JSON.parse(readFileSync(env.CIRCUIT_PATH, "utf8")) as CompiledCircuit;
    const proof = await nativeProver(env.BB_PATH, log).prove(circuit, inputs as unknown as InputMap);
    const pis: Buffer[] = [];
    for (let i = 0; i < proof.publicInputs.length; i += 32) pis.push(Buffer.from(proof.publicInputs.subarray(i, i + 32)));
    let refused = false;
    let reason = "";
    try {
      const sim = await clients(net, signerOf(p2)).attest.submit_proof({ platform: keys[p2].publicKey(), order_id: Buffer.from(o2.id, "hex"), circuit_id: net.circuits.testbankCredit, proof: Buffer.from(proof.proof), public_inputs: pis });
      resultOrThrow(sim);
      reason = "UNEXPECTED: the contract accepted a reused alert";
    } catch (e) {
      refused = true;
      reason = humanError(e, "attest", net);
    }
    const cancelTx = await send(p2, () => cancelOrder({ net, signer: signerOf(p2) }, o2.id)).catch(() => null);
    d.reuse = { otherPlatform: p2, otherOrderId: o2.id, refused, reason, cancelTx };
    log("demo reuse attempt", { refused, platform: p2 });
    return d.reuse;
  }

  const ipLimit = limiter(30, 60 * 60_000);
  const proofLimit = limiter(20, 60 * 60_000);
  const circuits = ownBankCircuits(net);
  const payLimit = limiter(20, 60 * 60_000);
  const ip = (c: { req: { header(n: string): string | undefined } }) => c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  const platformParam = (s: string): DemoPlatformId | null => (s === "a" || s === "b" ? s : null);

  function routes() {
    const app = new Hono();
    app.get("/", (c) => c.json({
      ready: state.ready,
      webhooks: state.webhooks,
      merchant: { name: DESK.name, bank: DESK.bank, bankId: desk.recipient.bankId, last4: desk.recipient.last4, recipientEmailHash: desk.recipient.emailHash },
      merchants: {
        desk: { name: DESK.name, bank: DESK.bank, last4: desk.recipient.last4, recipientEmailHash: desk.recipient.emailHash, teller: "inside the NFA API" },
        ...(o.cloud && cloudRecipient ? { cloud: { name: CLOUD_DESK.name, bank: CLOUD_DESK.bank, last4: cloudRecipient.last4, recipientEmailHash: cloudRecipient.emailHash, teller: "its own cloud service" } } : {}),
      },
      attest: net.contracts.attest,
      platforms: Object.fromEntries((["a", "b"] as const).map((p) => [p, { ...DEMO_PLATFORMS[p], address: keys[p].publicKey() }])),
    }));

    app.post("/:p/orders", async (c) => {
      const p = platformParam(c.req.param("p"));
      if (!p) return c.json({ error: "unknown platform" }, 404);
      const lim = ipLimit(ip(c));
      if (!lim.ok) return c.json({ error: `Too many demo orders. Try again in ${lim.retryAfter}s.` }, 429);
      const b = z.object({ naira: z.number().int().min(1_000).max(500_000), merchant: z.enum(["desk", "cloud"]).default("desk") }).safeParse(await c.req.json().catch(() => ({})));
      if (!b.success) return c.json({ error: "naira must be a whole amount between 1,000 and 500,000" }, 400);
      if (b.data.merchant === "cloud" && !(o.cloud && cloudRecipient)) return c.json({ error: "The cloud desk isn't available on this server." }, 400);
      try {
        const order = await open(p, BigInt(b.data.naira) * 100n, true, b.data.merchant);
        return c.json({ order: json(order), amount: formatNaira(order.amount_kobo), reference: order.referenceText });
      } catch (e) {
        return c.json({ error: humanError(e, "attest", net) }, 400);
      }
    });

    /** The visitor is the merchant: an order to be paid into their own bank account. */
    app.post("/:p/own-orders", async (c) => {
      const p = platformParam(c.req.param("p"));
      if (!p) return c.json({ error: "unknown platform" }, 404);
      const lim = ipLimit(ip(c));
      if (!lim.ok) return c.json({ error: `Too many demo orders. Try again in ${lim.retryAfter}s.` }, 429);
      const b = ownOrderBody.safeParse(await c.req.json().catch(() => ({})));
      if (!b.success) return c.json({ error: "Choose a supported bank, a whole amount between ₦100 and ₦10,000, your alert address and your account's last 4 digits." }, 400);
      try {
        const orderId = await orderIdFor(`${p}-own-${Date.now()}-${randomBytes(4).toString("hex")}`);
        const order = await openOnChain(p, orderId, { bankId: b.data.bank, recipientEmailHash: b.data.emailHash, recipientLast4: b.data.last4, amountKobo: BigInt(b.data.naira) * 100n, addOffset: true, expiresIn: OWN_ORDER_SECS });
        book.set(orderId, { platform: p, merchant: "own", orderId, createdAt: Date.now(), emails: [], jobIds: [], webhooks: [] });
        return c.json({ order: json(order) });
      } catch (e) {
        return c.json({ error: humanError(e, "attest", net) }, 400);
      }
    });

    /**
     * Submits a proof made in the visitor's browser. The contract alone decides, so nothing here
     * vouches for it. The order is read from the chain, so a server restart while a real
     * transfer is on its way loses nothing.
     */
    app.post("/:p/orders/:id/proof", async (c) => {
      const p = platformParam(c.req.param("p"));
      const id = c.req.param("id");
      if (!p || !/^[0-9a-f]{64}$/.test(id)) return c.json({ error: "unknown order" }, 404);
      const lim = proofLimit(ip(c));
      if (!lim.ok) return c.json({ error: `Too many proofs. Try again in ${lim.retryAfter}s.` }, 429);
      const b = ownProofBody.safeParse(await c.req.json().catch(() => ({})));
      if (!b.success) return c.json({ error: "That isn't a proof." }, 400);
      const platform = keys[p].publicKey();
      const order = await read.get(platform, id).catch(() => null);
      if (!order) return c.json({ error: "unknown order" }, 404);
      const circuitId = circuits[String(order.bank_id) as OwnBank];
      if (!circuitId) return c.json({ error: "This order's bank isn't supported yet." }, 400);
      try {
        const r = await send(p, () => submitOrderProof({ net, signer: signerOf(p) }, { platform, orderId: id, circuitId, proof: Buffer.from(b.data.proof, "base64"), publicInputs: Buffer.from(b.data.publicInputs, "base64") }));
        log("own-bank order verified", { platform: p, bank: String(order.bank_id), tx: r.tx });
        return c.json({ tx: r.tx });
      } catch (e) {
        return c.json({ error: humanError(e, "attest", net) }, 400);
      }
    });

    /** The buyer "pays" at TestBank: the desk gets a signed credit alert; its Teller does the rest. */
    app.post("/:p/orders/:id/pay", async (c) => {
      const p = platformParam(c.req.param("p"));
      const d = book.get(c.req.param("id"));
      if (!p || !d || d.platform !== p) return c.json({ error: "unknown demo order" }, 404);
      if (d.merchant === "own") return c.json({ error: "Pay this order from your own bank." }, 409);
      const b = z.object({ tamper: z.boolean().default(false), token: z.string().regex(/^[0-9a-f]{48}$/).optional() }).safeParse(await c.req.json().catch(() => ({})));
      if (!b.success) return c.json({ error: "Open a TestBank account first." }, 400);
      const lim = payLimit(ip(c));
      if (!lim.ok) return c.json({ error: `Too many TestBank transfers. Try again in ${lim.retryAfter}s.` }, 429);
      const order = await read.get(keys[p].publicKey(), d.orderId);
      if (order.status !== 0) return c.json({ error: "This order isn't open." }, 409);
      const tamper = b.data.tamper;
      const to = d.merchant === "cloud" ? CLOUD_DESK : DESK;
      let eml = "";
      const deliver = async () => {
        eml = signCreditAlert({ to: to.alertAddress, amountKobo: order.amount_kobo, last4: String(to.last4), senderName: "TESTBANK CUSTOMER", narration: order.referenceText ?? "" }, bankKey);
        if (tamper) eml = tamperAmount(eml);
        else d.eml = eml;
        // The cloud desk's Teller is another service: the alert reaches its HTTP inbox, as mail would.
        if (d.merchant === "cloud") return o.cloud!.deliver(eml, cloudOrderTag(d.orderId), tamper);
        return desk.teller.submit(eml, { tampered: tamper });
      };
      // A forged alert moves no money (that's the scam). A real one is a transfer from the
      // buyer's TestBank account: no balance, no alert.
      let jobId: string;
      let balanceKobo: string | undefined;
      try {
        if (tamper) jobId = await deliver();
        else {
          if (!o.tb) return c.json({ error: "TestBank accounts aren't available on this server." }, 503);
          if (!b.data.token) return c.json({ error: "Open a TestBank account and get test naira first." }, 402);
          const r = await o.tb.transfer(b.data.token, order.amount_kobo, `${DEMO_PLATFORMS[p].name} order ${d.orderId.slice(0, 10)} · ${order.referenceText ?? ""} · to ${to.name}`, deliver);
          jobId = r.result; balanceKobo = r.account.balanceKobo;
        }
      } catch (e) {
        if (e instanceof TestbankError) return c.json({ error: e.message }, e.status);
        return c.json({ error: `The merchant's Teller didn't take the alert: ${(e as Error).message.slice(0, 160)}` }, 502);
      }
      d.jobIds.push(jobId);
      d.emails.push({ jobId, tampered: tamper, eml });
      if (tamper) d.tampered = [...(d.tampered ?? []), jobId];
      return c.json({ jobId, tampered: tamper, ...(balanceKobo ? { balanceKobo } : {}) });
    });

    /** Everything the demo page shows: chain state (the truth), Teller steps, webhook receipt. */
    app.get("/:p/orders/:id", async (c) => {
      const p = platformParam(c.req.param("p"));
      const d = book.get(c.req.param("id"));
      if (p && !d && /^[0-9a-f]{64}$/.test(c.req.param("id"))) {
        // Opened before a restart: the chain still has the order, only the demo's extras are gone.
        const order = await read.get(keys[p].publicKey(), c.req.param("id")).catch(() => null);
        if (order) return c.json({ order: json(order), verification: null, teller: [], webhooks: [], released: null, reuse: null, emails: [], deliveries: [] });
      }
      if (!p || !d || d.platform !== p) return c.json({ error: "unknown demo order" }, 404);
      const order = await read.get(keys[p].publicKey(), d.orderId);
      const verification = order.status === 1 ? await read.verification(keys[p].publicKey(), d.orderId).catch(() => null) : null;
      const teller = d.merchant === "cloud"
        ? await o.cloud!.jobs(cloudOrderTag(d.orderId), new Set(d.tampered ?? [])).catch(() => [])
        : d.jobIds.map((id) => desk.teller.job(id)).filter((j) => !!j).map((j) => ({ id: j.id, outcome: j.outcome, tx: j.tx, steps: j.steps, tampered: j.hint?.tampered ?? false }));
      return c.json({
        merchant: d.merchant,
        order: json(order),
        verification: verification ? json(verification) : null,
        teller,
        webhooks: d.webhooks,
        released: d.released ?? null,
        reuse: d.reuse ?? null,
        emails: d.emails,
        deliveries: (await o.platforms.deliveries(keys[p].publicKey())).filter((x) => x.orderId === d.orderId),
      });
    });

    app.post("/:p/orders/:id/reuse", async (c) => {
      const p = platformParam(c.req.param("p"));
      const d = book.get(c.req.param("id"));
      if (!p || !d || d.platform !== p) return c.json({ error: "unknown demo order" }, 404);
      const lim = ipLimit(ip(c));
      if (!lim.ok) return c.json({ error: `Too many demo actions. Try again in ${lim.retryAfter}s.` }, 429);
      const first = await read.get(keys[p].publicKey(), d.orderId);
      if (first.status !== 1) return c.json({ error: "Pay and verify this order first." }, 409);
      if (d.reuse) return c.json({ reuse: d.reuse });
      try {
        return c.json({ reuse: await reuse(d, first) });
      } catch (e) {
        return c.json({ error: humanError(e, "attest", net) }, 400);
      }
    });

    /** The demo platform's webhook receiver: verifies the signature, then "releases" its own escrow. */
    app.post("/:p/webhook", async (c) => {
      const p = platformParam(c.req.param("p"));
      const secret = p ? secrets[p] : undefined;
      if (!p || !secret) return c.json({ error: "no webhook here" }, 404);
      const raw = await c.req.text();
      const valid = await verifyWebhook(secret, raw, c.req.header("nfa-signature"));
      if (!valid) return c.json({ error: "bad signature" }, 401);
      const ev = JSON.parse(raw) as WebhookEvent;
      const d = book.get(ev.orderId);
      if (d && d.platform === p) {
        d.webhooks.push({ received: Date.now(), type: ev.type, signatureValid: true });
        // A careful platform confirms on-chain before releasing; this one does too.
        if (ev.type === "payment_verified" && (await read.isVerified(keys[p].publicKey(), ev.orderId))) d.released = Date.now();
      }
      return c.json({ ok: true });
    });
    return app;
  }

  return { state, routes, keys };
}
