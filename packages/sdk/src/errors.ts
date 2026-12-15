/**
 * Contract error codes mapped to sentences a buyer or merchant can act on.
 * Codes 1–35 are nfa_escrow (contracts/nfa-escrow/src/types.rs); 101–110 are
 * nfa-interface's PaymentError, surfaced by contracts that call verify_naira_payment.
 */
export const ESCROW_ERRORS: Record<number, string> = {
  1: "The escrow contract isn't set up yet.",
  2: "This asset isn't accepted by the escrow.",
  3: "Enter an amount greater than zero.",
  4: "The rate must be greater than zero.",
  5: "That ad doesn't exist.",
  6: "This ad is paused by the merchant.",
  7: "Only the merchant who created this ad can change it.",
  8: "The merchant doesn't have enough liquidity for that amount.",
  9: "That amount is outside the ad's minimum and maximum.",
  10: "That deal doesn't exist.",
  11: "The deal isn't in a state that allows this action.",
  12: "Too many open deals at this price right now. Try again in a minute.",
  13: "Bank details for the naira recipient are required.",
  14: "Only this ad's Teller key can do that.",
  15: "You're not allowed to flag this deal.",
  16: "The default window hasn't passed yet.",
  17: "The payer can already finalise by default, so escalation isn't available.",
  18: "Escalation opens 24 hours after the payment claim.",
  19: "This deal hasn't expired yet.",
  20: "The ad's bond reserve is too low to post a dispute bond.",
  21: "Only the arbitration contract can do that.",
  22: "The proof didn't verify. The alert was edited, or it isn't a real bank alert.",
  23: "The alert is from a different bank than this deal's recipient.",
  24: "Wrong alert type: release needs a credit alert, a payment claim needs a debit alert.",
  25: "The bank's signing key isn't valid in the registry for the alert's date.",
  26: "The alert amount doesn't match this deal's exact naira amount.",
  27: "The alert is dated before the deal was opened.",
  28: "The alert doesn't show who was paid, so it can't settle this deal.",
  29: "The alert was paid to a different account than this deal's recipient.",
  30: "The alert's reference doesn't match this deal.",
  31: "This alert has already been used to settle a deal.",
  32: "Disputes aren't enabled on this escrow yet.",
  33: "The bond has already been matched.",
  34: "You can't take your own ad.",
  35: "That's above the maximum deal size.",
};

export const PAYMENT_ERRORS: Record<number, string> = {
  101: "The proof didn't verify.",
  102: "Wrong alert type.",
  103: "Wrong bank.",
  104: "The bank key isn't valid for that date.",
  105: "Wrong amount.",
  106: "The alert predates the payment request.",
  107: "The alert doesn't bind the recipient.",
  108: "Wrong recipient.",
  109: "Wrong reference.",
  110: "This alert was already used.",
};

/** Turns anything a contract call throws into one readable sentence. Never "[object Object]". */
export function humanError(e: unknown): string {
  const text = e instanceof Error ? e.message : typeof e === "string" ? e : (() => { try { return JSON.stringify(e); } catch { return String(e); } })();
  const m = /Error\(Contract, #(\d+)\)/.exec(text);
  if (m) {
    const code = Number(m[1]);
    return ESCROW_ERRORS[code] ?? PAYMENT_ERRORS[code] ?? `Contract error #${code}.`;
  }
  if (/ProofRejected|verification failed|UnreachableCodeReached|WasmVm, InvalidAction/i.test(text)) return ESCROW_ERRORS[22]!;
  if (/NotAllowedError|The operation either timed out or was not allowed/i.test(text)) return "Passkey prompt was cancelled.";
  if (/insufficient|underfunded|balance/i.test(text)) return "Not enough balance for this transaction.";
  if (/timeout|timed out|fetch failed|NetworkError/i.test(text)) return "The network is slow right now. Please try again.";
  return text.length > 220 ? `${text.slice(0, 217)}…` : text;
}
