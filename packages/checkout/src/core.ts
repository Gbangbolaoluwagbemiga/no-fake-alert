/**
 * Framework-free core of the "Pay with Naira" checkout: the instructions a payer needs, and the
 * glue between a proof and a contract call. No network calls happen here; the host app
 * decides how proofs are made (in the browser with @nofakealert/prover, or by the payee's
 * Teller) and how they are submitted (its own contract, through verify_naira_payment).
 */

export interface NairaPayee {
  /** Bank name as the payer sees it in their banking app. */
  bank: string;
  accountName: string;
  /** Full NUBAN; shown only to the payer of this checkout. */
  accountNumber: string;
}

export interface NairaPaymentRequest {
  /** Exact amount in kobo. Contracts match the exact amount, so the payer must not round it. */
  amountKobo: bigint;
  /** Narration to type, e.g. NFA-7F3K2Q. A secondary check when the bank shows it. */
  reference: string;
  payee: NairaPayee;
}

/** A proof as the verifier takes it: the raw proof bytes and 32-byte public inputs. */
export interface NairaProof {
  proof: Uint8Array;
  publicInputs: Uint8Array;
}

/** `5_001_300n` → `"₦50,013.00"`. Integer maths only: never a float near money. */
export function formatKobo(kobo: bigint): string {
  if (kobo < 0n) throw new Error("negative amount");
  const naira = kobo / 100n;
  const k = (kobo % 100n).toString().padStart(2, "0");
  return `₦${naira.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${k}`;
}

/** `"0012343456"` → `"001 234 3456"`: easier to copy by eye; the copy button copies digits only. */
export function groupAccount(n: string): string {
  const d = n.replace(/\D/g, "");
  return d.length === 10 ? `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}` : d;
}

/** Checks a request before showing it, so a host bug can't ask someone to pay the wrong thing. */
export function validateRequest(r: NairaPaymentRequest): string | null {
  if (r.amountKobo <= 0n) return "Amount must be greater than zero.";
  if (!/^\d{10}$/.test(r.payee.accountNumber)) return "Account number must be 10 digits (NUBAN).";
  if (!/^NFA-[A-Z0-9]{6}$/.test(r.reference)) return "Reference must look like NFA-XXXXXX.";
  if (!r.payee.bank.trim() || !r.payee.accountName.trim()) return "Bank and account name are required.";
  return null;
}

/** The step-by-step text shown to the payer (also handy for a USSD/SMS fallback). */
export function instructions(r: NairaPaymentRequest): string[] {
  return [
    `Send exactly ${formatKobo(r.amountKobo)} (not rounded) by bank transfer.`,
    `To ${r.payee.accountName}, ${r.payee.bank}, account ${groupAccount(r.payee.accountNumber)}.`,
    `Type ${r.reference} as the narration/description if your bank allows it.`,
    "When the bank alert arrives, the payment is proven from the bank's signed email. Screenshots are never accepted.",
  ];
}

/** Splits public inputs into the 32-byte fields Soroban contracts take (`Vec<BytesN<32>>`). */
export function splitPublicInputs(bytes: Uint8Array): Uint8Array[] {
  if (bytes.length % 32 !== 0) throw new Error("public inputs must be a multiple of 32 bytes");
  const out: Uint8Array[] = [];
  for (let i = 0; i < bytes.length; i += 32) out.push(bytes.subarray(i, i + 32));
  return out;
}

export type CheckoutStatus =
  | { step: "awaiting_payment" }
  | { step: "proving"; startedAt: number }
  | { step: "submitting" }
  | { step: "settled"; tx: string; detail?: string }
  | { step: "error"; message: string };
