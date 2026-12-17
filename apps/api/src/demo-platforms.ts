import { createHmac, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { Hono } from "hono";
import { z } from "zod";
import { Keypair } from "@stellar/stellar-sdk";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import type { CompiledCircuit, InputMap } from "@noir-lang/noir_js";
import { TESTBANK_CREDIT } from "@nofakealert/bank-templates";
import { buildCreditInputs, modulusFromKey } from "@nofakealert/prover";
import { clients, resultOrThrow, formatNaira, humanError, orderIdFor, orders, openOrder, cancelOrder, verifyWebhook, webhookRegistration, type NfaNetwork, type OrderView, type WebhookEvent } from "@nofakealert/sdk";
import { nativeProver } from "@nofakealert/teller";
import { loadOrCreateKey, signCreditAlert, tamperAmount } from "@nofakealert/testbank";
import { DESK, type Desk, type Log } from "./desk";
import type { AppEnv } from "./env";
import { jsonSafe, type PlatformService } from "./platforms";
import { limiter } from "./ratelimit";
import type { StellarOps } from "./stellar";

/**
 * Two FICTIONAL P2P platforms, to show the integration end to end. They stand for no real
 * company. Each has its own Stellar key (derived from the desk key, testnet only), opens
 * orders on nfa-attest for the hosted desk merchant, registers a webhook with the NFA API
 * like any platform would, and "releases" from its own (simulated, off-chain) escrow when a
 * correctly signed payment_verified webhook arrives.
 */
export const DEMO_PLATFORMS = {
  a: { name: "Demo Platform A", note: "fictional P2P platform" },
  b: { name: "Demo Platform B", note: "fictional P2P platform" },
} as const;
export type DemoPlatformId = keyof typeof DEMO_PLATFORMS;

interface DemoOrder {
  platform: DemoPlatformId;
  orderId: string;
  createdAt: number;
  /** The signed alert, kept only for the "reuse" demo; TestBank alerts are fictional test data. */
  eml?: string;
  /** Teller jobs for this order's alerts, forged ones included. */
  jobIds: string[];
  /** Signed webhook deliveries this platform received for the order. */
  webhooks: Array<{ received: number; type: string; signatureValid: boolean }>;
  released?: number;
  reuse?: { otherPlatform: DemoPlatformId; otherOrderId: string; refused: boolean; reason: string; cancelTx: string | null };
}

const derived = (secret: string, label: string) => Keypair.fromRawEd25519Seed(createHmac("sha256", secret).update(label).digest());

export async function startDemoPlatforms(o: { env: AppEnv; net: NfaNetwork; ops: StellarOps; log: Log; desk: Desk; platforms: PlatformService; publicUrl?: string }) {
  const { env, net, desk, log } = o;
  const keys: Record<DemoPlatformId, Keypair> = { a: derived(env.DEMO_MERCHANT_SECRET, "nfa-demo-platform-a"), b: derived(env.DEMO_MERCHANT_SECRET, "nfa-demo-platform-b") };
  const signerOf = (p: DemoPlatformId) => ({ publicKey: keys[p].publicKey(), ...basicNodeSigner(keys[p], net.networkPassphrase) });
  const secrets: Partial<Record<DemoPlatformId, string>> = {};
  const book = new Map<string, DemoOrder>();
  const read = orders(net);
  const bankKey = loadOrCreateKey();
  const state = { ready: false, webhooks: false, error: null as string | null };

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
  const terms = (amountKobo: bigint, addOffset: boolean) => ({
    bankId: desk.recipient.bankId, recipientEmailHash: desk.recipient.emailHash, recipientLast4: desk.recipient.last4, amountKobo, addOffset, expiresIn: 1800,
  });

  /** Opens a new order on platform `p` for the desk merchant. */
  async function open(p: DemoPlatformId, amountKobo: bigint, addOffset = true): Promise<OrderView> {
    const orderId = await orderIdFor(`${p}-${Date.now()}-${randomBytes(4).toString("hex")}`);
    const { order } = await openOrder({ net, signer: signerOf(p) }, { orderId, ...terms(amountKobo, addOffset) });
    book.set(orderId, { platform: p, orderId, createdAt: Date.now(), jobIds: [], webhooks: [] });
    return order;
  }

  /**
   * Reuse attempt: the same genuine alert, freshly proven, offered for an order on the other
   * platform for the same amount. The contract refuses it (AlreadyUsed, #110) because the
   * alert's nullifier was spent by the first order. Simulated, so nothing is paid for a refusal.
   */
  async function reuse(d: DemoOrder, first: OrderView) {
    if (!d.eml) throw new Error("This order wasn't paid through the demo.");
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
    const cancelTx = await cancelOrder({ net, signer: signerOf(p2) }, o2.id).catch(() => null);
    d.reuse = { otherPlatform: p2, otherOrderId: o2.id, refused, reason, cancelTx };
    log("demo reuse attempt", { refused, platform: p2 });
    return d.reuse;
  }

  const ipLimit = limiter(30, 60 * 60_000);
  const ip = (c: { req: { header(n: string): string | undefined } }) => c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  const platformParam = (s: string): DemoPlatformId | null => (s === "a" || s === "b" ? s : null);

  function routes() {
    const app = new Hono();
    app.get("/", (c) => c.json({
      ready: state.ready,
      webhooks: state.webhooks,
      merchant: { name: DESK.name, bank: DESK.bank, bankId: desk.recipient.bankId, last4: desk.recipient.last4, recipientEmailHash: desk.recipient.emailHash },
      attest: net.contracts.attest,
      platforms: Object.fromEntries((["a", "b"] as const).map((p) => [p, { ...DEMO_PLATFORMS[p], address: keys[p].publicKey() }])),
    }));

    app.post("/:p/orders", async (c) => {
      const p = platformParam(c.req.param("p"));
      if (!p) return c.json({ error: "unknown platform" }, 404);
      const lim = ipLimit(ip(c));
      if (!lim.ok) return c.json({ error: `Too many demo orders. Try again in ${lim.retryAfter}s.` }, 429);
      const b = z.object({ naira: z.number().int().min(1_000).max(500_000) }).safeParse(await c.req.json().catch(() => ({})));
      if (!b.success) return c.json({ error: "naira must be a whole amount between 1,000 and 500,000" }, 400);
      try {
        const order = await open(p, BigInt(b.data.naira) * 100n);
        return c.json({ order: json(order), amount: formatNaira(order.amount_kobo), reference: order.referenceText });
      } catch (e) {
        return c.json({ error: humanError(e, "attest", net) }, 400);
      }
    });

    /** The buyer "pays" at TestBank: the desk gets a signed credit alert; its Teller does the rest. */
    app.post("/:p/orders/:id/pay", async (c) => {
      const p = platformParam(c.req.param("p"));
      const d = book.get(c.req.param("id"));
      if (!p || !d || d.platform !== p) return c.json({ error: "unknown demo order" }, 404);
      const b = z.object({ tamper: z.boolean().default(false) }).safeParse(await c.req.json().catch(() => ({})));
      const order = await read.get(keys[p].publicKey(), d.orderId);
      if (order.status !== 0) return c.json({ error: "This order isn't open." }, 409);
      let eml = signCreditAlert({ to: DESK.alertAddress, amountKobo: order.amount_kobo, last4: String(DESK.last4), senderName: "TESTBANK CUSTOMER", narration: order.referenceText ?? "" }, bankKey);
      const tamper = b.success && b.data.tamper;
      if (tamper) eml = tamperAmount(eml);
      else d.eml = eml;
      const jobId = desk.teller.submit(eml, { tampered: tamper });
      d.jobIds.push(jobId);
      return c.json({ jobId, tampered: tamper });
    });

    /** Everything the demo page shows: chain state (the truth), Teller steps, webhook receipt. */
    app.get("/:p/orders/:id", async (c) => {
      const p = platformParam(c.req.param("p"));
      const d = book.get(c.req.param("id"));
      if (!p || !d || d.platform !== p) return c.json({ error: "unknown demo order" }, 404);
      const order = await read.get(keys[p].publicKey(), d.orderId);
      const verification = order.status === 1 ? await read.verification(keys[p].publicKey(), d.orderId).catch(() => null) : null;
      const jobs = d.jobIds.map((id) => desk.teller.job(id)).filter((j) => !!j);
      return c.json({
        order: json(order),
        verification: verification ? json(verification) : null,
        teller: jobs.map((j) => ({ id: j.id, outcome: j.outcome, tx: j.tx, steps: j.steps, tampered: j.hint?.tampered ?? false })),
        webhooks: d.webhooks,
        released: d.released ?? null,
        reuse: d.reuse ?? null,
        deliveries: o.platforms.deliveries(keys[p].publicKey()).filter((x) => x.orderId === d.orderId),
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
