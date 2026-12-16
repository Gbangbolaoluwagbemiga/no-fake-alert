import { dkimSignatures, headerValue, isSharedProviderDomain, parseMessage } from "@nofakealert/prover/browser";

/**
 * Merchant onboarding checks (CLAUDE.md §4.10 #3). A merchant may publish an ad only after one of
 * their own alerts has gone the whole way: signed by a registered bank key, addressed to the inbox
 * the ad will commit to, proven in this browser, and accepted by the on-chain verifier with outputs
 * that match the ad. Everything here is pure so the rules can be read in one place.
 */

export interface AlertProfile { alertAddress: string; name: string; last4: string; toSalt: string; nameSalt: string }

export type CheckId = "signed" | "bank" | "inbox" | "proof" | "verifier" | "binding" | "account" | "registry";
export interface Check { id: CheckId; ok: boolean; label: string; detail: string }

/** The only bank whose key is in the testnet registry today. */
export const LIVE_BANK = { id: "TESTBANK", dkimDomain: "alerts.testbank.nfa" } as const;

/** Ties a passed check to the exact details it was run with: editing any of them asks for a new check. */
export function fingerprint(p: AlertProfile): string {
  return [p.alertAddress.trim().toLowerCase(), p.last4, p.name.trim(), p.toSalt, p.nameSalt].join("|");
}

export function profileComplete(p: AlertProfile): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.alertAddress) && /^\d{4}$/.test(p.last4) && /^[A-Z .'-]{2,40}$/.test(p.name);
}

const addressOf = (v: string) => (/<([^>]+)>/.exec(v)?.[1] ?? v).trim().toLowerCase();

/**
 * Cheap checks before spending a minute on a proof: which bank signed it and who it was sent to.
 * Catches the two usual setup mistakes (a forwarded copy from the wrong inbox, an unsupported bank).
 */
export function precheck(eml: string, p: AlertProfile): Check[] {
  let msg;
  try { msg = parseMessage(eml); } catch { return [{ id: "bank", ok: false, label: "Readable email", detail: "This file isn't an email (.eml) we can read." }]; }
  const sigs = dkimSignatures(msg);
  const bank = sigs.find((s) => s.domain === LIVE_BANK.dkimDomain);
  const shared = sigs.filter((s) => isSharedProviderDomain(s.domain)).map((s) => s.domain);
  const checks: Check[] = [];
  checks.push(bank
    ? { id: "bank", ok: true, label: "Bank template", detail: `Signed by ${bank.domain} (selector ${bank.selector}): the TestBank credit template.` }
    : {
        id: "bank", ok: false, label: "Bank template",
        detail: sigs.length === 0
          ? "No DKIM signature at all, so nothing can be proven. Is this a screenshot export or a forwarded copy that dropped the headers?"
          : shared.length === sigs.length
            ? `Only signed by an email service (${shared.join(", ")}), which signs for every customer: not proof the bank sent it.`
            : `Signed by ${sigs.map((s) => s.domain).join(", ")}, which isn't in the registry yet. TestBank is the only live bank; see /banks for the rest.`,
      });
  const toHeaders = msg.headers.filter((h) => h.name === "to");
  const to = toHeaders.length === 1 ? addressOf(headerValue(toHeaders[0]!)) : null;
  const want = p.alertAddress.trim().toLowerCase();
  checks.push(to === null
    ? { id: "inbox", ok: false, label: "Sent to your inbox", detail: toHeaders.length ? "More than one To: header: rejected." : "No To: header." }
    : to === want
      ? { id: "inbox", ok: true, label: "Sent to your inbox", detail: `Addressed to ${to}, the inbox your ad commits to.` }
      : { id: "inbox", ok: false, label: "Sent to your inbox", detail: `Addressed to ${to}, but your ad would commit to ${want}. Proofs from this inbox would be refused (T30).` });
  return checks;
}

/** What the verifier returned for the test proof, in the shape the SDK decodes. */
export interface VerifiedFacts { bank_id: string; kind: number; account_last4: number; to_hash: Uint8Array; amount_kobo: bigint; timestamp: bigint }

/**
 * Checks after the on-chain verifier accepted the proof: the outputs must be the ones the ad
 * will demand from every buyer's payment, or Teller's proofs would never release a deal.
 */
export function postcheck(f: VerifiedFacts, expectedToHash: bigint, p: AlertProfile, registryValid: boolean): Check[] {
  const toHash = BigInt("0x" + Array.from(f.to_hash, (b) => b.toString(16).padStart(2, "0")).join("") || "0");
  return [
    f.bank_id === LIVE_BANK.id && f.kind === 0
      ? { id: "verifier", ok: true, label: "Stellar verifier accepts it", detail: `nfa_verifier checked the proof: ${f.bank_id} credit alert.` }
      : { id: "verifier", ok: false, label: "Stellar verifier accepts it", detail: `The verifier read a ${f.kind === 0 ? "credit" : "debit"} alert from ${f.bank_id}; ads need a ${LIVE_BANK.id} credit alert.` },
    toHash === expectedToHash
      ? { id: "binding", ok: true, label: "Proof binds your inbox", detail: "to_hash equals the salted hash your ad will store, so only alerts sent to you can release your deals." }
      : { id: "binding", ok: false, label: "Proof binds your inbox", detail: "to_hash differs from your ad's salted inbox hash. Check the inbox spelling, or that your salts weren't reset." },
    String(f.account_last4).padStart(4, "0") === p.last4
      ? { id: "account", ok: true, label: "Account last 4 match", detail: `The signed body credits ****${p.last4}.` }
      : { id: "account", ok: false, label: "Account last 4 match", detail: `The signed body credits ****${String(f.account_last4).padStart(4, "0")}, not ****${p.last4}.` },
    registryValid
      ? { id: "registry", ok: true, label: "Key live in the registry", detail: "nfa_registry.is_valid says this key, domain and From pair is valid at the alert's date." }
      : { id: "registry", ok: false, label: "Key live in the registry", detail: "nfa_registry doesn't list this key as valid at the alert's date (revoked or not yet executed)." },
  ];
}

export const allOk = (checks: Check[]) => checks.length > 0 && checks.every((c) => c.ok);
