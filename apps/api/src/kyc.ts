import { normalizeName } from "@nofakealert/bank-templates";
import type { Store } from "./store";

/**
 * KYC for the stolen-account name match (T19). Only a verified name counts, because whoever
 * controls a stolen bank account knows its holder's name.
 *
 * - `mock` (the default, and what the hosted demo uses): **MOCK, test only.** It records the
 *   name the user types, with no document or liveness check, so judges can try the flow
 *   without a Didit key. It proves nothing about identity.
 * - `didit`: the real path (Didit ID verification) is selected with KYC_PROVIDER=didit and
 *   DIDIT_API_KEY. The session/webhook adapter is not built yet; the API refuses rather than
 *   pretending (see README "What's not done").
 *
 * Records hold the normalised name only, keyed by Stellar address, and are never returned
 * by the public API: anyone can ask whether an address is verified, not who it is.
 */
export interface KycRecord { name: string; provider: "mock" | "didit"; at: string }

export function kycService(store: Store, provider: "mock" | "didit") {
  const key = (address: string) => `kyc:${address}`;
  return {
    provider,
    async get(address: string): Promise<KycRecord | null> {
      const v = await store.getKv(key(address));
      return v ? (JSON.parse(v) as KycRecord) : null;
    },
    /** Mock verification. Write-once per address, so nobody can overwrite another user's record. */
    async mockVerify(address: string, fullName: string): Promise<{ ok: true; record: KycRecord } | { ok: false; error: string }> {
      if (provider !== "mock") return { ok: false, error: "Mock KYC is disabled on this server." };
      const name = normalizeName(fullName);
      if (name.split(" ").length < 2) return { ok: false, error: "Enter your first and last name as your bank shows them." };
      if (await store.getKv(key(address))) return { ok: false, error: "This address already has a verified name." };
      const record: KycRecord = { name, provider: "mock", at: new Date().toISOString() };
      await store.setKv(key(address), JSON.stringify(record));
      return { ok: true, record };
    },
  };
}

export type Kyc = ReturnType<typeof kycService>;
