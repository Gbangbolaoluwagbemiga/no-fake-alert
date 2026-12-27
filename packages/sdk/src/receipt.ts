import { Buffer } from "buffer";
import { clients } from "./client";
import { humanError } from "./errors";
import { decodeReference } from "./format";
import { TESTNET, type NfaNetwork } from "./network";
import { AlertKind, type PaymentFacts } from "./generated/verifier";

/**
 * A payment receipt: a zero-knowledge proof of a bank alert that anyone can re-check against
 * Stellar. Whoever stores or relays the bytes can't forge one: every check below runs against
 * the live contracts (read-only simulations, no transaction and no fee).
 */
export interface ReceiptBytes {
  /** Registered circuit id, e.g. "tb_credit" or "tb_debit". */
  circuit: string;
  proof: Uint8Array;
  /** Public inputs, 32 bytes each, concatenated. */
  publicInputs: Uint8Array;
}

export interface ReceiptFacts {
  bankId: string;
  kind: "credit" | "debit";
  amountKobo: bigint;
  /** Credit: the credited account's last 4 digits. Debit: the account the payer sent to. */
  accountLast4: string;
  /** False when the alert doesn't show 4 digits (Zenith): `accountLast4` then means nothing, so don't display it. */
  showsAccount: boolean;
  /** Unix seconds, from the bank's signed Date header. */
  timestamp: number;
  reference: string | null;
  /** Hex of the DKIM-signature hash: the same for every proof of the same email. */
  nullifier: string;
}

export type ReceiptCheck =
  | {
      ok: true;
      facts: ReceiptFacts;
      /** The bank key that signed the alert is in nfa_registry and valid at the alert's time. */
      keyRegistered: boolean;
      /** This alert already paid a platform order, escrow deal or pledge on NFA's contracts. */
      alertSpent: boolean;
    }
  | { ok: false; reason: string };

export const RECEIPT_LIMITS = { proofBytes: 32_768, publicInputs: 64 } as const;

/** Checks a receipt against nfa_verifier, nfa_registry and the nullifier set. Never throws. */
export async function checkReceipt(r: ReceiptBytes, net: NfaNetwork = TESTNET): Promise<ReceiptCheck> {
  if (!/^[a-z0-9_]{1,32}$/.test(r.circuit)) return { ok: false, reason: "Unknown circuit." };
  if (r.proof.length === 0 || r.proof.length > RECEIPT_LIMITS.proofBytes) return { ok: false, reason: "The proof has the wrong size." };
  if (r.publicInputs.length === 0 || r.publicInputs.length % 32 !== 0 || r.publicInputs.length / 32 > RECEIPT_LIMITS.publicInputs)
    return { ok: false, reason: "The public inputs have the wrong size." };
  const { verifier, registry } = clients(net);
  const inputs: Buffer[] = [];
  for (let i = 0; i < r.publicInputs.length; i += 32) inputs.push(Buffer.from(r.publicInputs.subarray(i, i + 32)));
  let f: PaymentFacts;
  try {
    const sim = await verifier.verify({ circuit_id: r.circuit, proof: Buffer.from(r.proof), public_inputs: inputs });
    const res = sim.result as unknown as { isOk(): boolean; unwrap(): PaymentFacts };
    if (!res.isOk()) return { ok: false, reason: "Stellar's verifier rejected this proof." };
    f = res.unwrap();
  } catch (e) {
    return { ok: false, reason: `Stellar's verifier rejected this proof (${humanError(e, net.contracts.verifier)}).` };
  }
  const [key, spent] = await Promise.all([
    registry
      .is_valid({ bank_id: f.bank_id, key_hash: f.key_hash, dkim_domain_hash: f.dkim_domain_hash, from_domain_hash: f.from_domain_hash, timestamp: f.timestamp, kind: f.kind })
      .then((t) => t.result === true)
      .catch(() => false),
    verifier.is_nullifier_used({ nullifier: f.nullifier }).then((t) => t.result === true).catch(() => false),
  ]);
  const debit = f.kind === AlertKind.Debit;
  return {
    ok: true,
    facts: {
      bankId: f.bank_id,
      kind: debit ? "debit" : "credit",
      amountKobo: BigInt(f.amount_kobo),
      accountLast4: String(debit ? f.recipient_last4 : f.account_last4).padStart(4, "0"),
      showsAccount: r.circuit !== net.circuits.zenithCredit && f.bank_id !== "ACCESS",
      timestamp: Number(f.timestamp),
      reference: decodeReference(f.reference),
      nullifier: Buffer.from(f.nullifier).toString("hex"),
    },
    keyRegistered: key,
    alertSpent: spent,
  };
}
