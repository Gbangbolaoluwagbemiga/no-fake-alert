import { TESTNET, type NfaNetwork } from "./network";

/**
 * Contract error codes mapped to sentences a buyer or merchant can act on.
 * Each contract numbers its errors from 1, so a bare "#13" is ambiguous: humanError
 * reads the failing contract's id from the diagnostic events and picks the right table.
 * Codes 1–37 are nfa_escrow (contracts/nfa-escrow/src/types.rs); 101–110 are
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
  36: "The verifier, registry and arbitration contracts can't be swapped.",
  37: "That configuration is outside the escrow's safe bounds.",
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


/** nfa_arbitration (contracts/nfa-arbitration/src/lib.rs). */
export const ARBITRATION_ERRORS: Record<number, string> = {
  1: "The arbitration contract isn't set up yet.",
  2: "Only the escrow contract can do that.",
  3: "This deal already has a dispute.",
  4: "There's no dispute for this deal.",
  5: "This dispute is already closed.",
  6: "Only the arbiter assigned to this dispute can rule on it.",
  7: "Only the payer or the locker of this deal can do that.",
  8: "This dispute already has the maximum amount of evidence.",
  9: "The payer still has time to match the bond.",
  10: "The bond has already been matched.",
  11: "This dispute doesn't need a bond.",
  12: "The arbiter's deadline hasn't passed yet.",
  13: "No arbiter is available right now.",
  14: "That address is already an arbiter.",
  15: "That address isn't an arbiter.",
  16: "This dispute already has an arbiter.",
};

/** nfa_registry (contracts/nfa-registry/src/lib.rs). */
export const REGISTRY_ERRORS: Record<number, string> = {
  1: "The registry isn't set up yet.",
  2: "That key proposal doesn't exist.",
  3: "The key proposal's timelock hasn't passed yet.",
  4: "That bank key isn't in the registry.",
  5: "The key's validity window is invalid.",
  6: "The key's alert-type mask is invalid.",
  7: "That bank key is already registered.",
};

/** Stellar Asset Contract (USDC) errors, from the SAC's ContractError. */
export const TOKEN_ERRORS: Record<number, string> = {
  1: "The token contract hit an internal error.",
  2: "The token doesn't support that operation.",
  6: "The receiving account doesn't exist yet.",
  8: "Token amounts can't be negative.",
  9: "The token allowance is too low.",
  10: "Not enough USDC for this transaction.",
  11: "This account isn't authorised to hold USDC.",
  12: "That amount is too large.",
  13: "The receiving account has no USDC trustline. Add one, or use a passkey wallet (no trustline needed).",
};

/** nfa_match_fund (contracts/nfa-match-fund/src/lib.rs). */
export const MATCH_FUND_ERRORS: Record<number, string> = {
  1: "That campaign doesn't exist.",
  2: "That pledge doesn't exist.",
  3: "Enter an amount between ₦1 and ₦10,000,000.",
  4: "The match rate is invalid.",
  5: "The deadline must be in the future.",
  6: "This campaign has ended.",
  7: "The campaign is still running.",
  8: "This pledge has already been matched.",
  9: "The sponsor's matching budget is used up.",
  10: "The campaign must commit to the beneficiary's alert address.",
  11: "This fund isn't approved to use No Fake Alert proofs yet.",
  12: "This fund isn't fully set up (verifier or registry missing).",
};

/** nfa_attest (contracts/nfa-attest/src/lib.rs). Proof failures use PAYMENT_ERRORS (101–110). */
export const ATTEST_ERRORS: Record<number, string> = {
  1: "That order doesn't exist on this platform.",
  2: "This platform already used that order id.",
  3: "This order is already verified or cancelled.",
  4: "This order expired before a proof arrived.",
  5: "Enter an amount between ₦1 and ₦10,000,000.",
  6: "An order must stay open between 10 minutes and 7 days.",
  7: "Another open order, on some platform, already pays this recipient exactly this amount. Use a unique amount (add_offset).",
  8: "No free unique amount for this recipient right now. Try again shortly.",
  9: "This contract isn't approved to use No Fake Alert proofs yet.",
  10: "The contract isn't fully set up (verifier or registry missing).",
  11: "The order must name the recipient's alert inbox or account digits.",
  12: "This order has no verified payment yet.",
};

export type ContractKind = "escrow" | "arbitration" | "registry" | "matchFund" | "attest" | "token" | "unknown";

/** Which of our contracts an id belongs to. */
export function contractKind(id: string, net: NfaNetwork): ContractKind {
  const c = net.contracts;
  if (id === c.escrow) return "escrow";
  if (id === c.arbitration) return "arbitration";
  if (id === c.registry) return "registry";
  if (id === c.matchFund) return "matchFund";
  if (id === c.attest) return "attest";
  if (id === c.usdc) return "token";
  return "unknown";
}

/**
 * Finds the root-cause contract error: the oldest diagnostic "error" event that names a
 * contract. RPC prints the event log newest first, so the root cause is the last match.
 */
export function failingContract(text: string, net: NfaNetwork = TESTNET): { kind: ContractKind; code: number } | null {
  const re = /contract:(C[A-Z2-7]{55})[^\n]{0,200}?Error\(Contract, #(\d+)\)/g;
  let last: { kind: ContractKind; code: number } | null = null;
  for (let m = re.exec(text); m; m = re.exec(text)) last = { kind: contractKind(m[1]!, net), code: Number(m[2]) };
  return last;
}

const TABLES: Record<ContractKind, Record<number, string>> = {
  escrow: ESCROW_ERRORS,
  arbitration: ARBITRATION_ERRORS,
  registry: REGISTRY_ERRORS,
  matchFund: MATCH_FUND_ERRORS,
  attest: ATTEST_ERRORS,
  token: TOKEN_ERRORS,
  unknown: {},
};

/**
 * Turns anything a contract call throws into one readable sentence. Never "[object Object]".
 * Simulation errors carry only "Error(Contract, #N)", so `called` says which contract was
 * invoked: a kind, or a contract id. It defaults to the escrow, which most app calls hit.
 */
export function humanError(e: unknown, called: ContractKind | string = "escrow", net: NfaNetwork = TESTNET): string {
  const contract: ContractKind = /^C[A-Z2-7]{55}$/.test(called) ? contractKind(called, net) : (called as ContractKind);
  const text = e instanceof Error ? e.message : typeof e === "string" ? e : (() => { try { return JSON.stringify(e); } catch { return String(e); } })();
  const root = failingContract(text, net);
  if (root && root.kind !== "unknown") {
    return TABLES[root.kind][root.code] ?? (root.kind === "escrow" || root.kind === "matchFund" || root.kind === "attest" ? PAYMENT_ERRORS[root.code] : undefined) ?? `${root.kind} contract error #${root.code}.`;
  }
  if (/TrustlineMissing|trustline entry is missing/i.test(text)) return TOKEN_ERRORS[13]!;
  const m = /Error\(Contract, #(\d+)\)/.exec(text);
  if (m) {
    const code = Number(m[1]);
    return TABLES[contract][code] ?? (contract === "escrow" || contract === "matchFund" || contract === "attest" ? PAYMENT_ERRORS[code] : undefined) ?? `Contract error #${code}.`;
  }
  if (/ProofRejected|verification failed|UnreachableCodeReached|WasmVm, InvalidAction/i.test(text)) return ESCROW_ERRORS[22]!;
  if (/NotAllowedError|The operation either timed out or was not allowed/i.test(text)) return "Passkey prompt was cancelled.";
  if (/insufficient|underfunded|balance/i.test(text)) return "Not enough balance for this transaction.";
  if (/timeout|timed out|fetch failed|NetworkError/i.test(text)) return "The network is slow right now. Please try again.";
  return text.length > 220 ? `${text.slice(0, 217)}…` : text;
}
