import { Buffer } from "buffer";
import { Keypair } from "@stellar/stellar-sdk";
import { clients, type Signer } from "./client";
import { bytesToHex, decodeReference, hexToBytes } from "./format";
import type { Order, OrderTerms, Stats, Verification } from "./generated/attest";
import { TESTNET, type NfaNetwork } from "./network";
import { sentHash } from "./tx";

/**
 * Proof of naira payment for any P2P platform (contracts/nfa-attest).
 *
 * The platform keeps its users, its order book and its own escrow. It opens an order on-chain
 * saying who must be paid and how much; the merchant's Teller (or anyone) submits a ZK proof of
 * the bank's signed credit alert; the order turns Verified and the platform releases. The
 * result is public and the same alert can never verify a second order, on any platform.
 */

export const ORDER_STATUS = ["Open", "Verified", "Cancelled"] as const;
export type OrderStatusName = (typeof ORDER_STATUS)[number];

export interface OrderView extends Order {
  /** Hex of the 32-byte order id. */
  id: string;
  statusName: OrderStatusName;
  /** `NFA-XXXXXX`, for the buyer's narration (checked only when the bank prints one). */
  referenceText: string | null;
}

const ZERO32 = "0".repeat(64);
const split32 = (b: Uint8Array) => {
  const out: Buffer[] = [];
  for (let i = 0; i < b.length; i += 32) out.push(Buffer.from(b.subarray(i, i + 32)));
  return out;
};

function orderIdBytes(id: string | Uint8Array): Buffer {
  if (typeof id === "string" && !/^(0x)?[0-9a-fA-F]{64}$/.test(id)) throw new Error("An order id is 32 bytes (64 hex characters). Use orderIdFor(yourOrderRef).");
  const b = typeof id === "string" ? hexToBytes(id) : id;
  if (b.length !== 32) throw new Error("An order id is 32 bytes (64 hex characters). Use orderIdFor(yourOrderRef).");
  return Buffer.from(b);
}

/**
 * The on-chain id for a platform's own order reference: SHA-256 of it, so the platform's
 * internal id isn't published and the mapping is deterministic (no table to keep).
 */
export async function orderIdFor(platformOrderRef: string): Promise<string> {
  const d = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(platformOrderRef));
  return bytesToHex(new Uint8Array(d));
}

function view(o: Order): OrderView {
  return { ...o, id: bytesToHex(o.order_id), statusName: ORDER_STATUS[o.status] ?? "Open", referenceText: decodeReference(o.reference) };
}

type Res<T> = { isOk(): boolean; unwrap(): T; unwrapErr(): { message: string } };

/**
 * The value of a contract `Result`, or an Error carrying the contract's error code. The
 * generated binding's Err can come back with an empty message, so the simulation's own text
 * ("HostError: Error(Contract, #N)") is used: humanError() turns it into a sentence.
 */
export function resultOrThrow<T>(tx: { result: Res<T>; simulation?: unknown }): T {
  const r = tx.result;
  if (r.isOk()) return r.unwrap();
  const sim = (tx.simulation as { error?: string } | undefined)?.error;
  throw new Error(sim || r.unwrapErr().message || "contract call failed");
}

function unwrap<T>(r: Res<T>): T {
  if (!r.isOk()) throw new Error(r.unwrapErr().message || "contract call failed");
  return r.unwrap();
}

/** What a platform asks for. Recipient values come from the merchant's NFA profile. */
export interface OrderRequest {
  /** 64-hex id (see orderIdFor). */
  orderId: string;
  bankId: string;
  /** Salted hash of the merchant's alert inbox, hex; empty or zero for account-digit banks. */
  recipientEmailHash?: string;
  recipientLast4: number;
  amountKobo: bigint;
  /** Let the contract add a unique ₦1–999 (recommended: it makes matching certain). Default true. */
  addOffset?: boolean;
  /** Seconds the order accepts proofs. Default 1 hour. */
  expiresIn?: number;
}

export function orderTerms(r: OrderRequest): OrderTerms {
  return {
    bank_id: r.bankId,
    recipient_email_hash: Buffer.from(hexToBytes((r.recipientEmailHash || ZERO32).padStart(64, "0"))),
    recipient_last4: r.recipientLast4,
    amount_kobo: r.amountKobo,
    add_offset: r.addOffset ?? true,
    expires_in: BigInt(r.expiresIn ?? 3600),
  };
}

const attestOf = (net: NfaNetwork | undefined, signer: Signer = {}) => clients(net ?? TESTNET, signer).attest;

/**
 * Opens an order, signed by the platform's key (`signer.publicKey` is the platform). Returns
 * the order as stored: tell the buyer `amount_kobo` (unique) and `referenceText`.
 */
export async function openOrder(c: { net?: NfaNetwork; signer: Signer & { publicKey: string } }, r: OrderRequest): Promise<{ order: OrderView; tx: string }> {
  const tx = await attestOf(c.net, c.signer).open_order({ platform: c.signer.publicKey, order_id: orderIdBytes(r.orderId), terms: orderTerms(r) });
  resultOrThrow(tx); // a refused order (e.g. AmountInUse) fails here, before anything is signed
  const sent = await tx.signAndSend();
  return { order: view(unwrap(sent.result)), tx: sentHash(sent) };
}

/** Submits a credit-alert proof for an order. Anyone may: the proof alone decides. */
export async function submitOrderProof(
  c: { net?: NfaNetwork; signer: Signer & { publicKey: string } },
  o: { platform: string; orderId: string; circuitId: string; proof: Uint8Array; publicInputs: Uint8Array },
): Promise<{ verification: Verification; tx: string }> {
  const tx = await attestOf(c.net, c.signer).submit_proof({
    platform: o.platform, order_id: orderIdBytes(o.orderId), circuit_id: o.circuitId, proof: Buffer.from(o.proof), public_inputs: split32(o.publicInputs),
  });
  resultOrThrow(tx);
  const sent = await tx.signAndSend();
  return { verification: unwrap(sent.result), tx: sentHash(sent) };
}

/** The platform withdraws an open order; its amount is free again at once. */
export async function cancelOrder(c: { net?: NfaNetwork; signer: Signer & { publicKey: string } }, orderId: string): Promise<string> {
  const tx = await attestOf(c.net, c.signer).cancel_order({ platform: c.signer.publicKey, order_id: orderIdBytes(orderId) });
  return sentHash(await tx.signAndSend());
}

/** Read-only order views (simulations: no signature, no fee). */
export function orders(net: NfaNetwork = TESTNET) {
  const a = attestOf(net);
  return {
    async get(platform: string, orderId: string): Promise<OrderView> {
      return view(resultOrThrow(await a.order({ platform, order_id: orderIdBytes(orderId) })));
    },
    /** True once a proof verified the order. The one call a platform needs before releasing. */
    async isVerified(platform: string, orderId: string): Promise<boolean> {
      return (await a.is_verified({ platform, order_id: orderIdBytes(orderId) })).result;
    },
    async verification(platform: string, orderId: string): Promise<Verification> {
      return resultOrThrow(await a.verification({ platform, order_id: orderIdBytes(orderId) }));
    },
    async stats(platform: string): Promise<Stats> { return (await a.platform_stats({ platform })).result; },
    async totals(): Promise<Stats> { return (await a.totals()).result; },
  };
}

/**
 * Calls `onChange` with the order now and whenever its status changes; stops once it is
 * Verified or Cancelled, or when the returned function is called. Polls: Soroban RPC has no
 * push. For server-side platforms, the API webhook is the push alternative.
 */
export function watchOrder(
  platform: string,
  orderId: string,
  onChange: (o: OrderView) => void,
  o: { net?: NfaNetwork; intervalMs?: number; read?: (platform: string, orderId: string) => Promise<OrderView>; onError?: (e: unknown) => void } = {},
): () => void {
  const read = o.read ?? ((p, id) => orders(o.net ?? TESTNET).get(p, id));
  let last: number | null = null;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const tick = async () => {
    if (stopped) return;
    try {
      const ord = await read(platform, orderId);
      if (stopped) return;
      if (ord.status !== last) { last = ord.status; onChange(ord); }
      if (ord.status !== 0) { stopped = true; return; }
    } catch (e) {
      o.onError?.(e);
    }
    if (!stopped) timer = setTimeout(tick, o.intervalMs ?? 3_000);
  };
  void tick();
  return () => { stopped = true; if (timer) clearTimeout(timer); };
}

/* ---------- Webhooks (NFA API → platform) ---------- */

/** Header the NFA API signs each webhook delivery with: `t=<unix seconds>,v1=<hex HMAC-SHA256>`. */
export const WEBHOOK_SIGNATURE_HEADER = "nfa-signature";
/** Deliveries older than this are refused by verifyWebhook (replay protection). */
export const WEBHOOK_TOLERANCE_SECS = 300;

async function hmacHex(secret: string, data: string): Promise<string> {
  const key = await globalThis.crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return bytesToHex(new Uint8Array(await globalThis.crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data))));
}

/** Signs a webhook body (what the NFA API does). */
export async function signWebhook(secret: string, rawBody: string, nowSecs = Math.floor(Date.now() / 1000)): Promise<string> {
  return `t=${nowSecs},v1=${await hmacHex(secret, `${nowSecs}.${rawBody}`)}`;
}

/**
 * Checks a webhook delivery on the platform's server. Pass the raw body exactly as received.
 * The webhook is a convenience: before releasing large amounts, a platform can also confirm
 * with `orders().isVerified()`, which reads the chain and trusts no one.
 */
export async function verifyWebhook(secret: string, rawBody: string, header: string | null | undefined, nowSecs = Math.floor(Date.now() / 1000)): Promise<boolean> {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header?.trim() ?? "");
  if (!m) return false;
  const t = Number(m[1]);
  if (Math.abs(nowSecs - t) > WEBHOOK_TOLERANCE_SECS) return false;
  const want = await hmacHex(secret, `${t}.${rawBody}`);
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ m[2]!.charCodeAt(i);
  return diff === 0;
}

/** The exact text a platform signs, with its Stellar key, to register a webhook URL. */
export function webhookRegistrationMessage(platform: string, url: string, timestamp: number): string {
  return `nfa-webhook-register:v1:${platform}:${url}:${timestamp}`;
}

/**
 * Builds the POST /v1/webhooks body. Signing with the same key that opens orders proves the
 * caller controls the platform, so nobody else can point its events somewhere.
 */
export function webhookRegistration(platformKey: Keypair, url: string, timestamp = Math.floor(Date.now() / 1000)) {
  const platform = platformKey.publicKey();
  const signature = Buffer.from(platformKey.sign(Buffer.from(webhookRegistrationMessage(platform, url, timestamp)))).toString("base64");
  return { platform, url, timestamp, signature };
}

/** Body of a webhook delivery. */
export interface WebhookEvent {
  /** Unique per event: RPC event id. Use it to drop duplicates (deliveries are at-least-once). */
  id: string;
  type: "order_opened" | "payment_verified" | "order_cancelled";
  platform: string;
  orderId: string;
  tx: string;
  ledger: number;
  at: string;
  data: Record<string, unknown>;
}
