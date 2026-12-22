import type { CompiledCircuit, InputMap } from "@noir-lang/noir_js";
import { compareNames, koboToNaira, nairaToKobo, type BankTemplate, type NameMatch } from "@nofakealert/bank-templates";
import { buildAlertInputs, dkimSignatures, modulusFromKey, nullifierFromSignatureLimbs, parseMessage, pickBankSignature } from "@nofakealert/prover";
import { checkDkim } from "./dkim-check";

/**
 * Teller's money path. Deterministic, rule-based, and the only code that can cause a
 * release: email -> DKIM check -> template parse -> match an open deal by its unique
 * amount -> prove locally -> release_with_proof. No LLM is involved anywhere here, and
 * nothing in an email's text can change what it does (T21): the email is only ever
 * parsed by fixed templates and proven; its words are never instructions.
 */

export type Step =
  | { step: "received"; at: number }
  | { step: "dkim"; at: number; ok: boolean; reason?: string }
  | { step: "parsed"; at: number; amountKobo: string; reference: string | null; last4: string }
  | { step: "matched"; at: number; dealId: string }
  | { step: "matched_order"; at: number; platform: string; orderId: string }
  | { step: "name"; at: number; result: NameMatch; provider: string }
  | { step: "proving"; at: number }
  | { step: "proved"; at: number; witnessMs: number; proveMs: number }
  | { step: "submitted"; at: number; tx: string }
  | { step: "note"; at: number; text: string }
  | { step: "held"; at: number; reason: string }
  | { step: "rejected"; at: number; reason: string }
  | { step: "failed"; at: number; reason: string };

/** `verified`: a platform order (nfa-attest) was proven paid; the platform releases from its own escrow. */
export type Outcome = "released" | "verified" | "rejected" | "held" | "failed";

export interface JobResult {
  outcome: Outcome;
  dealId: string | null;
  /** Set when the alert paid a platform order rather than an NFA escrow deal. */
  order?: { platform: string; orderId: string };
  tx: string | null;
  steps: Step[];
}

/** An open order on any P2P platform that uses nfa-attest, waiting for a payment to this merchant. */
export interface OpenOrder {
  platform: string;
  /** 64-hex order id. */
  orderId: string;
  amountKobo: bigint;
  reference: string | null;
  createdAt: bigint;
  expiresAt: bigint;
}

export interface OpenDeal {
  id: bigint;
  state: number;
  nairaKobo: bigint;
  reference: string | null;
  createdAt: bigint;
  /** Who will receive the asset; used to look up their verified name (T19). */
  payer?: string;
  /** Pay-by time (unix seconds), to spot payments that arrive late. */
  payBy?: bigint;
}

/** What Teller needs from the chain. Implemented over RPC in chain.ts, mocked in tests. */
export interface TellerChain {
  /** The open deal reserved for (recipient owner, exact amount), if any. */
  openDealForAmount(nairaKobo: bigint): Promise<OpenDeal | null>;
  releaseWithProof(dealId: bigint, circuitId: string, proof: Uint8Array, publicInputs: Uint8Array): Promise<string>;
  /**
   * This merchant's recent deal with `reference`, in any state. Optional: used only to
   * explain an alert that matches no open deal (partial, over- or late payment).
   */
  dealByReference?(reference: string): Promise<OpenDeal | null>;
  /**
   * Any-platform mode (optional): the open nfa-attest order, on any platform, for exactly this
   * amount to this merchant. With it, one Teller proves payments for the merchant's orders on
   * every platform that integrates NFA, not only NFA's own escrow.
   */
  openOrderForAmount?(nairaKobo: bigint): Promise<OpenOrder | null>;
  submitOrderProof?(platform: string, orderId: string, circuitId: string, proof: Uint8Array, publicInputs: Uint8Array): Promise<string>;
  /**
   * Whether this alert's nullifier is already spent on-chain (optional). The chain refuses a
   * reused alert anyway (T7); asking first gives the merchant a clear answer and skips proving.
   */
  nullifierUsed?(nullifierHex: string): Promise<boolean>;
}

/** The reason text for an alert whose nullifier is already spent; chat.ts words it as information, not fraud. */
export const ALREADY_USED = "already used: this exact bank alert already proved a payment on-chain. Each email works once (T7), so nothing new happened.";

const naira = (kobo: bigint) => `₦${koboToNaira(kobo < 0n ? -kobo : kobo)}`;

/**
 * Why an alert with no open deal for its exact amount wasn't released, in words the merchant
 * can act on. The deal is found by the reference in the narration, when there is one.
 */
export function explainUnmatched(amountKobo: bigint, reference: string | null, deal: (OpenDeal & { settled?: boolean }) | null): string {
  if (!reference) return `No open deal for exactly ${naira(amountKobo)} and no NFA reference in the narration: an unrelated payment, or the bank cut the narration. Check your statement.`;
  if (!deal) return `No open deal for exactly ${naira(amountKobo)}, and reference ${reference} isn't one of your recent deals.`;
  const id = `deal #${deal.id}`;
  if (deal.state >= 3) return `${id} (${reference}) is already settled. This ${naira(amountKobo)} payment needs a manual refund to the sender.`;
  if (amountKobo < deal.nairaKobo) return `Partial payment for ${id}: ${naira(amountKobo)} of ${naira(deal.nairaKobo)} received, ${naira(deal.nairaKobo - amountKobo)} still owed. Ask the payer to send the rest, or refund it.`;
  if (amountKobo > deal.nairaKobo) return `Overpayment for ${id}: ${naira(amountKobo)} received but the deal is for ${naira(deal.nairaKobo)} (${naira(amountKobo - deal.nairaKobo)} too much). Refund the difference, then release by hand.`;
  return `${id} matches this amount but isn't open (state ${deal.state}). Review it on the dashboard.`;
}

export interface Prover {
  prove(circuit: CompiledCircuit, inputs: InputMap): Promise<{ proof: Uint8Array; publicInputs: Uint8Array; witnessMs: number; proveMs: number }>;
}

export interface PipelineConfig {
  template: BankTemplate;
  circuitId: string;
  circuit: CompiledCircuit;
  bankPublicKeyPem: string;
  /** The merchant's alert inbox, exactly as it appears in the signed To: header. */
  alertAddress: string;
  salts: { to: bigint; name: bigint };
  /**
   * DKIM signatures (b=) of alerts this Teller already released with. The same alert can
   * never release twice on-chain (global nullifier, T7); this just says so before proving.
   */
  seen?: Set<string>;
  /**
   * The payer's KYC-verified name, if they have one (T19). Only a verified name counts: a
   * self-typed name proves nothing, since whoever controls a stolen account knows its name.
   */
  verifiedName?: (payer: string) => Promise<{ name: string; provider: string } | null>;
}

/** Parses a Date header into unix seconds; NaN-safe. */
const unix = (d: string) => Math.floor(Date.parse(d.trim()) / 1000);

export async function processAlert(
  eml: string,
  cfg: PipelineConfig,
  chain: TellerChain,
  prover: Prover,
  onStep: (s: Step) => void = () => {},
): Promise<JobResult> {
  const steps: Step[] = [];
  const push = (s: Step) => { steps.push(s); onStep(s); };
  const done = (outcome: Outcome, dealId: string | null = null, tx: string | null = null): JobResult => ({ outcome, dealId, tx, steps });
  push({ step: "received", at: Date.now() });

  const dk = checkDkim(eml, cfg.template, cfg.bankPublicKeyPem);
  push({ step: "dkim", at: Date.now(), ok: dk.ok, ...(dk.ok ? {} : { reason: dk.reason }) });
  if (!dk.ok) {
    push({ step: "rejected", at: Date.now(), reason: dk.reason });
    return done("rejected");
  }

  let built;
  try {
    built = buildAlertInputs(eml, cfg.template, modulusFromKey(cfg.bankPublicKeyPem), cfg.salts);
  } catch (e) {
    push({ step: "rejected", at: Date.now(), reason: `not a ${cfg.template.bankId} credit alert: ${(e as Error).message}` });
    return done("rejected");
  }
  const { facts, inputs } = built;
  const signature = pickBankSignature(dkimSignatures(parseMessage(eml)), cfg.template).tags.get("b")?.replace(/\s+/g, "") ?? "";
  const nullifier = nullifierFromSignatureLimbs((inputs as unknown as { signature: string[] }).signature).toString(16).padStart(64, "0");
  if (chain.nullifierUsed && (await chain.nullifierUsed(nullifier).catch(() => false))) {
    push({ step: "rejected", at: Date.now(), reason: ALREADY_USED });
    return done("rejected");
  }
  if (cfg.seen?.has(signature)) {
    push({ step: "rejected", at: Date.now(), reason: "duplicate: this exact alert already released a deal. Each bank email can be used once (T7)." });
    return done("rejected");
  }
  const reference = /^NFA-[A-Z0-9]{6}$/.exec(facts.narration.trim())?.[0] ?? null;
  push({ step: "parsed", at: Date.now(), amountKobo: facts.amountKobo.toString(), reference, last4: facts.last4 });

  // Only alerts to this merchant's own inbox can bind the deal's recipient (T30).
  if (facts.toAddress.toLowerCase() !== cfg.alertAddress.toLowerCase()) {
    push({ step: "rejected", at: Date.now(), reason: "alert was sent to a different inbox than this merchant's" });
    return done("rejected");
  }

  const ts = unix(facts.date);
  const prove = async () => {
    push({ step: "proving", at: Date.now() });
    try {
      const p = await prover.prove(cfg.circuit, inputs as unknown as InputMap);
      push({ step: "proved", at: Date.now(), witnessMs: Math.round(p.witnessMs), proveMs: Math.round(p.proveMs) });
      return p;
    } catch (e) {
      push({ step: "failed", at: Date.now(), reason: `proving failed: ${(e as Error).message.slice(0, 200)}` });
      return null;
    }
  };

  /** A platform order: same checks as a deal (reference, date), then nfa-attest submit_proof. */
  async function proveOrder(o: OpenOrder): Promise<JobResult> {
    const ref = { platform: o.platform, orderId: o.orderId };
    const held = (reason: string) => { push({ step: "held", at: Date.now(), reason }); return { ...done("held"), order: ref }; };
    if (o.reference && reference && o.reference !== reference) return held(`reference ${reference} doesn't match the order's ${o.reference}`);
    if (!Number.isFinite(ts) || BigInt(ts) < o.createdAt) return held("alert is dated before the order was opened");
    push({ step: "matched_order", at: Date.now(), platform: o.platform, orderId: o.orderId });
    const p = await prove();
    if (!p) return { ...done("failed"), order: ref };
    try {
      const tx = await chain.submitOrderProof!(o.platform, o.orderId, cfg.circuitId, p.proof, p.publicInputs);
      cfg.seen?.add(signature);
      push({ step: "submitted", at: Date.now(), tx });
      return { ...done("verified", null, tx), order: ref };
    } catch (e) {
      push({ step: "failed", at: Date.now(), reason: (e as Error).message.slice(0, 300) });
      return { ...done("failed"), order: ref };
    }
  }

  const deal = await chain.openDealForAmount(facts.amountKobo);
  const order = chain.openOrderForAmount && chain.submitOrderProof ? await chain.openOrderForAmount(facts.amountKobo) : null;
  if (deal && order) {
    // Each contract keeps amounts unique on its own, so a deal and a platform order can share
    // one. The alert's nullifier can only ever be used once, so guessing could pay the wrong
    // one: the merchant decides.
    push({ step: "held", at: Date.now(), reason: `this payment matches both deal #${deal.id} and an order on platform ${order.platform.slice(0, 6)}… for the same amount. Check the payer and release the right one by hand.` });
    return done("held", deal.id.toString());
  }
  if (!deal && order) return proveOrder(order);
  if (!deal) {
    const byRef = reference && chain.dealByReference ? await chain.dealByReference(reference).catch(() => null) : null;
    push({ step: "held", at: Date.now(), reason: explainUnmatched(facts.amountKobo, reference, byRef) });
    return done("held", byRef ? byRef.id.toString() : null);
  }
  const id = deal.id.toString();
  if (deal.reference && reference && deal.reference !== reference) {
    push({ step: "held", at: Date.now(), reason: `reference ${reference} doesn't match the deal's ${deal.reference}` });
    return done("held", id);
  }
  if (!Number.isFinite(ts) || BigInt(ts) < deal.createdAt) {
    push({ step: "held", at: Date.now(), reason: "alert is dated before the deal was opened" });
    return done("held", id);
  }
  push({ step: "matched", at: Date.now(), dealId: id });
  if (deal.payBy && BigInt(ts) > deal.payBy) {
    // Still open, so the USDC is still locked for this buyer: releasing is right. Flag it anyway.
    push({ step: "note", at: Date.now(), text: `Paid ${Math.round((ts - Number(deal.payBy)) / 60)} min after the pay-by time. Released because the deal was still open.` });
  }

  // Stolen-account check (T19): a mismatch holds the trade for the merchant; it never rejects,
  // because banks print names differently. Done before proving so no proof is wasted.
  if (cfg.verifiedName && deal.payer) {
    const v = await cfg.verifiedName(deal.payer).catch(() => null);
    if (v) {
      const result = compareNames(facts.senderName, v.name);
      push({ step: "name", at: Date.now(), result, provider: v.provider });
      if (result === "mismatch") {
        push({ step: "held", at: Date.now(), reason: "the sender's name on the bank alert doesn't match the buyer's verified name: possibly a payment from someone else's account. Review before releasing." });
        return done("held", id);
      }
    }
  }

  const p = await prove();
  if (!p) return done("failed", id);

  try {
    const tx = await chain.releaseWithProof(deal.id, cfg.circuitId, p.proof, p.publicInputs);
    cfg.seen?.add(signature);
    push({ step: "submitted", at: Date.now(), tx });
    return done("released", id, tx);
  } catch (e) {
    push({ step: "failed", at: Date.now(), reason: (e as Error).message.slice(0, 300) });
    return done("failed", id);
  }
}

export { nairaToKobo };
