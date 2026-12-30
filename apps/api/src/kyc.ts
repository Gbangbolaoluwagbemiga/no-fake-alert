import { normalizeName } from "@nofakealert/bank-templates";
import type { Didit } from "./didit";
import type { Store } from "./store";

/**
 * KYC for the stolen-account name match (T19). Only a verified name counts, because whoever
 * controls a stolen bank account knows its holder's name.
 *
 * - `mock` (**MOCK, test only**): records the name the user types, with no document or liveness
 *   check, so a local run can try the flow without a Didit key. It proves nothing about identity.
 *   A server using Didit neither offers it nor counts names typed under it earlier.
 * - `didit`: Didit checks an ID document and the person's face (liveness). The hosted
 *   site uses this one. The name is read from the
 *   decision Didit returns to our API key, never from the browser or the webhook body.
 *
 * A Didit record replaces a mock one, and a newer approved Didit session replaces an older one
 * (a legal name change). Starting a session doesn't prove the caller owns the address, so someone
 * could attach their own verified name to another person's address. The name match only ever
 * *holds* a trade for the merchant to review; it never moves or blocks funds by itself (README).
 *
 * Records hold the normalised name only, keyed by Stellar address, and are never returned
 * by the public API: anyone can ask whether an address is verified, not who it is.
 */
/** `sandbox` marks a name from Didit's sandbox (simulated results), and stays with the record if the server later moves to a live key. */
export interface KycRecord { name: string; provider: "mock" | "didit"; at: string; sandbox?: true }

type Result<T> = ({ ok: true } & T) | { ok: false; error: string };

export function kycService(store: Store, provider: "mock" | "didit", didit?: Didit) {
  const key = (address: string) => `kyc:${address}`;
  const sessionKey = (id: string) => `kyc-didit-session:${id}`;
  const get = async (address: string): Promise<KycRecord | null> => {
    const v = await store.getKv(key(address));
    const record = v ? (JSON.parse(v) as KycRecord) : null;
    return record?.provider === "mock" && provider !== "mock" ? null : record;
  };
  return {
    provider,
    offers: { mock: provider === "mock", didit: !!didit, diditSandbox: !!didit?.sandbox },
    get,
    /** Mock verification. Write-once per address, so nobody can overwrite another user's record. */
    async mockVerify(address: string, fullName: string): Promise<Result<{ record: KycRecord }>> {
      if (provider !== "mock") return { ok: false, error: "Mock KYC is disabled on this server." };
      const name = normalizeName(fullName);
      if (name.split(" ").length < 2) return { ok: false, error: "Enter your first and last name as your bank shows them." };
      if (await store.getKv(key(address))) return { ok: false, error: "This address already has a verified name." };
      const record: KycRecord = { name, provider: "mock", at: new Date().toISOString() };
      await store.setKv(key(address), JSON.stringify(record));
      return { ok: true, record };
    },
    /** Opens a Didit session (ID document + liveness) for `address` and returns the hosted page's URL. */
    async startDidit(address: string): Promise<Result<{ url: string; sessionId: string }>> {
      if (!didit) return { ok: false, error: "Didit verification isn't configured on this server." };
      const s = await didit.createSession(address);
      await store.setKv(sessionKey(s.sessionId), JSON.stringify({ address, state: "pending" }));
      return { ok: true, ...s };
    },
    /**
     * Reads the session's decision from Didit and, if it's approved for the address that opened it,
     * stores the name from the ID document. Safe to call any number of times (redirect, webhook,
     * retries): only sessions this server opened count, and the verdict always comes from Didit.
     */
    async completeDidit(sessionId: string): Promise<Result<{ status: string; record?: KycRecord }>> {
      if (!didit) return { ok: false, error: "Didit verification isn't configured on this server." };
      const raw = await store.getKv(sessionKey(sessionId));
      if (!raw) return { ok: false, error: "Unknown verification session." };
      const pending = JSON.parse(raw) as { address: string; state: string };
      const d = await didit.decision(sessionId);
      if (d.status !== "Approved") return { ok: true, status: d.status };
      if (d.vendorData !== pending.address) return { ok: false, error: "The session belongs to another address." };
      if (!d.firstName || !d.lastName) return { ok: false, error: "Didit approved the session but returned no name from the document." };
      const name = normalizeName(`${d.firstName} ${d.lastName}`);
      if (pending.state !== "done") {
        const record: KycRecord = { name, provider: "didit", at: new Date().toISOString(), ...(didit.sandbox ? { sandbox: true as const } : {}) };
        await store.setKv(key(pending.address), JSON.stringify(record));
        await store.setKv(sessionKey(sessionId), JSON.stringify({ address: pending.address, state: "done" }));
        return { ok: true, status: d.status, record };
      }
      return { ok: true, status: d.status };
    },
    /** Webhook deliveries are retried with the same event id. Marked only once handled, so a failed one is retried. */
    async eventSeen(eventId: string): Promise<boolean> { return !!(await store.getKv(`kyc-didit-event:${eventId}`)); },
    async markEvent(eventId: string): Promise<void> { await store.setKv(`kyc-didit-event:${eventId}`, "1"); },
  };
}

export type Kyc = ReturnType<typeof kycService>;
