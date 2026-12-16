import type { CompiledCircuit, InputMap } from "@noir-lang/noir_js";
import { compareNames, nairaToKobo, type BankTemplate, type NameMatch } from "@nofakealert/bank-templates";
import { buildCreditInputs, modulusFromKey } from "@nofakealert/prover";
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
  | { step: "name"; at: number; result: NameMatch; provider: string }
  | { step: "proving"; at: number }
  | { step: "proved"; at: number; witnessMs: number; proveMs: number }
  | { step: "submitted"; at: number; tx: string }
  | { step: "held"; at: number; reason: string }
  | { step: "rejected"; at: number; reason: string }
  | { step: "failed"; at: number; reason: string };

export type Outcome = "released" | "rejected" | "held" | "failed";

export interface JobResult {
  outcome: Outcome;
  dealId: string | null;
  tx: string | null;
  steps: Step[];
}

export interface OpenDeal {
  id: bigint;
  state: number;
  nairaKobo: bigint;
  reference: string | null;
  createdAt: bigint;
  /** Who will receive the asset; used to look up their verified name (T19). */
  payer?: string;
}

/** What Teller needs from the chain. Implemented over RPC in chain.ts, mocked in tests. */
export interface TellerChain {
  /** The open deal reserved for (recipient owner, exact amount), if any. */
  openDealForAmount(nairaKobo: bigint): Promise<OpenDeal | null>;
  releaseWithProof(dealId: bigint, circuitId: string, proof: Uint8Array, publicInputs: Uint8Array): Promise<string>;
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
    built = buildCreditInputs(eml, cfg.template, modulusFromKey(cfg.bankPublicKeyPem), cfg.salts);
  } catch (e) {
    push({ step: "rejected", at: Date.now(), reason: `not a ${cfg.template.bankId} credit alert: ${(e as Error).message}` });
    return done("rejected");
  }
  const { facts, inputs } = built;
  const reference = /^NFA-[A-Z0-9]{6}$/.exec(facts.narration.trim())?.[0] ?? null;
  push({ step: "parsed", at: Date.now(), amountKobo: facts.amountKobo.toString(), reference, last4: facts.last4 });

  // Only alerts to this merchant's own inbox can bind the deal's recipient (T30).
  if (facts.toAddress.toLowerCase() !== cfg.alertAddress.toLowerCase()) {
    push({ step: "rejected", at: Date.now(), reason: "alert was sent to a different inbox than this merchant's" });
    return done("rejected");
  }

  const deal = await chain.openDealForAmount(facts.amountKobo);
  if (!deal) {
    push({ step: "held", at: Date.now(), reason: `no open deal for exactly ${facts.amountKobo} kobo (partial, late or unrelated payment)` });
    return done("held");
  }
  const id = deal.id.toString();
  if (deal.reference && reference && deal.reference !== reference) {
    push({ step: "held", at: Date.now(), reason: `reference ${reference} doesn't match the deal's ${deal.reference}` });
    return done("held", id);
  }
  const ts = unix(facts.date);
  if (!Number.isFinite(ts) || BigInt(ts) < deal.createdAt) {
    push({ step: "held", at: Date.now(), reason: "alert is dated before the deal was opened" });
    return done("held", id);
  }
  push({ step: "matched", at: Date.now(), dealId: id });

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

  push({ step: "proving", at: Date.now() });
  let p;
  try {
    p = await prover.prove(cfg.circuit, inputs as unknown as InputMap);
  } catch (e) {
    push({ step: "failed", at: Date.now(), reason: `proving failed: ${(e as Error).message.slice(0, 200)}` });
    return done("failed", id);
  }
  push({ step: "proved", at: Date.now(), witnessMs: Math.round(p.witnessMs), proveMs: Math.round(p.proveMs) });

  try {
    const tx = await chain.releaseWithProof(deal.id, cfg.circuitId, p.proof, p.publicInputs);
    push({ step: "submitted", at: Date.now(), tx });
    return done("released", id, tx);
  } catch (e) {
    push({ step: "failed", at: Date.now(), reason: (e as Error).message.slice(0, 300) });
    return done("failed", id);
  }
}

export { nairaToKobo };
