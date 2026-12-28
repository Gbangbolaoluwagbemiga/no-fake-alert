"use client";

import { useQuery } from "@tanstack/react-query";
import { API_URL } from "./config";
import { withTimeout } from "./timeout";

/** Ways to open the shared bot with a one-time code: the app (`appUrl`), the website (`url`) or a pasted message (`code`). */
export interface TelegramLink { url: string; appUrl: string; code: string; bot: string; expiresInSecs: number }

export interface DeskInfo {
  name: string;
  bank: string;
  bankId: string;
  accountNumber: string;
  last4: number;
  merchant: string;
  teller: string;
  adId: number | null;
  ready: boolean;
  tellerMetrics: { alerts: number; released: number; rejected: number; held: number; failed: number; proveMsTotal: number; lastHeartbeat: { at: number; tx: string } | null };
  /** The cloud desk: a second demo merchant whose Teller runs as its own service, not in the API. */
  cloud?: { name: string; adId: number; last4: number; accountNumber: string } | null;
}

export type JobStep =
  | { step: "name"; at: number; result: "match" | "partial" | "mismatch"; provider: string }
  | { step: "received"; at: number }
  | { step: "dkim"; at: number; ok: boolean; reason?: string }
  | { step: "parsed"; at: number; amountKobo: string; reference: string | null; last4: string }
  | { step: "matched"; at: number; dealId: string }
  | { step: "matched_order"; at: number; platform: string; orderId: string }
  | { step: "proving"; at: number }
  | { step: "proved"; at: number; witnessMs: number; proveMs: number }
  | { step: "submitted"; at: number; tx: string }
  | { step: "held" | "rejected" | "failed"; at: number; reason: string };

export interface TellerJob {
  id: string;
  outcome: "running" | "released" | "verified" | "rejected" | "held" | "failed";
  tx: string | null;
  steps: JobStep[];
  tampered?: boolean;
}

/** An nfa-attest order as the API returns it (bigints as strings, bytes as hex). */
export interface AttestOrder {
  id: string;
  platform: string;
  amount_kobo: string;
  bank_id: string;
  created_at: string;
  expires_at: string;
  status: number;
  statusName: "Open" | "Verified" | "Cancelled";
  referenceText: string | null;
}

export interface DemoPlatforms {
  ready: boolean;
  webhooks: boolean;
  attest: string;
  merchant: { name: string; bank: string; bankId: string; last4: number; recipientEmailHash: string };
  /** Merchants a demo platform can open orders for; `cloud` only when its Teller service is configured. */
  merchants?: Partial<Record<DemoMerchant, { name: string; bank: string; last4: number; recipientEmailHash: string; teller: string }>>;
  platforms: Record<"a" | "b", { name: string; note: string; address: string }>;
}

export type DemoMerchant = "desk" | "cloud";

export interface DemoOrderState {
  merchant?: DemoMerchant | "own";
  order: AttestOrder;
  verification: { circuit_id: string; nullifier: string; alert_time: string; verified_at: string } | null;
  teller: Array<TellerJob & { tampered: boolean }>;
  webhooks: Array<{ received: number; type: string; signatureValid: boolean }>;
  released: number | null;
  reuse: { otherPlatform: "a" | "b"; otherOrderId: string; refused: boolean; reason: string; cancelTx: string | null } | null;
  /** TestBank's emails to the merchant for this order (fictional). Absent on an older API. */
  emails?: Array<{ jobId: string; tampered: boolean; eml: string }>;
  deliveries: Array<{ eventId: string; type: string; status: number | null; attempts: number; at: string }>;
}

/** No API call takes this long; a stalled connection must not freeze the page (lib/timeout.ts). */
const API_TIMEOUT_MS = 45_000;
/** Calls that prove or wait for a transaction to land on Stellar before answering. */
const SLOW = () => AbortSignal.timeout(120_000);

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`${API_URL}${path}`, { ...init, signal: init?.signal ?? AbortSignal.timeout(API_TIMEOUT_MS), headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
  } catch (e) {
    if ((e as Error).name === "TimeoutError") throw new Error("The No Fake Alert API didn't answer in time. Please try again.");
    throw new Error("Can't reach the No Fake Alert API right now. Please try again.");
  }
  const body = (await withTimeout(r.json(), API_TIMEOUT_MS, "The No Fake Alert API").catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(body.error ?? `Request failed (${r.status})`);
  return body;
}

/** A TestBank test-naira account (apps/api/src/testbank-accounts.ts). Its token lives only in this browser. */
export interface TbAccount {
  number: string;
  name: string;
  balanceKobo: string;
  opened: number;
  txs: Array<{ at: number; kind: "faucet" | "transfer"; amountKobo: string; memo: string; balanceKobo: string }>;
}

export interface FundInfo {
  ready: boolean;
  error: string | null;
  campaignId: number | null;
  contract: string;
  sponsor: string;
  school: { address: string; name: string; bank: string; accountNumber: string; alertAddress: string };
}

/** The demo desk paying a sell deal: TestBank transfer, then its debit proof on-chain. */
export interface SellJob {
  outcome: "waiting" | "running" | "paid" | "failed" | "finalized";
  steps: Array<{ at: number; text: string; tx?: string }>;
  /** The TestBank credit alert in the seller's demo inbox. */
  creditEml: string | null;
  error: string | null;
}

export const api = {
  /** A one-time link that makes the opening chat follow this address (shared bot, apps/api/src/telegram.ts). */
  telegramLink: (address: string) => call<TelegramLink>("/telegram/link", { method: "POST", body: JSON.stringify({ address }) }),
  /** What became of a code this browser made. */
  telegramState: (code: string) => call<{ state: "pending" | "linked" | "expired" }>(`/telegram/link/${code}`),
  telegramUnlink: (code: string) => call<{ state: string }>(`/telegram/link/${code}/unlink`, { method: "POST" }),
  fund: () => call<FundInfo>("/fund"),
  fundDonate: (pledgeId: string, token: string) =>
    call<{ tx: string; matched: string; proveMs: number; balanceKobo?: string }>("/fund/donate", { signal: SLOW(), method: "POST", body: JSON.stringify({ pledgeId, token }) }),
  desk: () => call<DeskInfo>("/desk"),
  /** A real alert is a transfer out of the buyer's TestBank account (`token`); a forged one moves nothing. */
  pay: (dealId: string, tamper = false, fromAccount: "own" | "other" = "own", token?: string) =>
    call<{ jobId: string; amount: string; reference: string; balanceKobo?: string }>("/testbank/pay", { method: "POST", body: JSON.stringify({ dealId, tamper, fromAccount, ...(token ? { token } : {}) }) }),
  tbOpen: (owner?: string) => call<{ token: string; account: TbAccount }>("/testbank/accounts", { method: "POST", body: JSON.stringify(owner ? { owner } : {}) }),
  tbMe: (token: string) => call<{ account: TbAccount }>("/testbank/accounts/me", { method: "POST", body: JSON.stringify({ token }) }),
  tbFaucet: (token: string) => call<{ account: TbAccount }>("/testbank/accounts/faucet", { method: "POST", body: JSON.stringify({ token }) }),
  kyc: (address: string) => call<{ verified: boolean; provider: "mock" | "didit" | null; mock: boolean; sandbox?: boolean; offers?: { mock: boolean; didit: boolean; diditSandbox?: boolean } }>(`/kyc/${address}`),
  /** Opens a Didit ID check (document + liveness); the browser goes to `url` and comes back to /kyc/done. */
  kycDiditStart: (address: string) => call<{ url: string; sessionId: string }>("/kyc/didit/session", { method: "POST", body: JSON.stringify({ address }) }),
  /** The API re-reads the decision from Didit; the redirect's own status is never trusted. */
  kycDiditComplete: (sessionId: string) => call<{ status: string; verified: boolean }>("/kyc/didit/complete", { method: "POST", body: JSON.stringify({ sessionId }) }),
  kycMock: (address: string, fullName: string) => call<{ verified: boolean }>("/kyc/mock", { method: "POST", body: JSON.stringify({ address, fullName }) }),
  jobs: (dealId: string) => call<{ jobs: TellerJob[] }>(`/deals/${dealId}/jobs`),
  /** 200 { tx, usdc } once minted; 202 { pending } while Circle's attestation is not ready. */
  cctpClaim: async (b: { source: string; burnTx: string; recipient: string }) => {
    const r = await fetch(`${API_URL}/cctp/claim`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
    const j = (await r.json().catch(() => ({}))) as { tx?: string; usdc?: number; pending?: boolean; message?: string; error?: string };
    if (r.status === 202) return { pending: true as const, message: j.message ?? "Waiting for Circle's attestation." };
    if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
    return { pending: false as const, tx: j.tx!, usdc: j.usdc! };
  },
  faucet: (address: string) => call<{ tx: string; usdc: number }>("/faucet", { signal: SLOW(), method: "POST", body: JSON.stringify({ address }) }),
  alert: (b: { to: string; amountKobo: string; last4: string; senderName: string; narration: string; tamper: boolean; kind?: "credit" | "debit"; recipientLast4?: string; recipientName?: string }) =>
    call<{ eml: string; amount: string }>("/testbank/alert", { method: "POST", body: JSON.stringify(b) }),
  debit: (dealId: string, payerInbox?: string) =>
    call<{ eml: string; sessionId: string; payerInbox: string }>("/testbank/debit", { method: "POST", body: JSON.stringify({ dealId, ...(payerInbox ? { payerInbox } : {}) }) }),
  putEvidence: (b: { dealId: string; by: "payer" | "locker"; note: string; sessionId?: string }) => call<{ hash: string }>("/evidence", { method: "POST", body: JSON.stringify(b) }),
  evidence: (dealId: string) =>
    call<{ sessionIdHashOnChain: string | null; bundles: Array<{ hash: string; by: string; body: { note?: string; sessionId?: string; at?: string }; created_at: string; sessionCheck: "match" | "mismatch" | null }> }>(`/evidence/${dealId}`),
  arbiter: () => call<{ demoArbiter: string; note: string }>("/arbiter"),
  rule: (dealId: string, winner: "payer" | "locker") => call<{ tx: string }>("/arbiter/rule", { signal: SLOW(), method: "POST", body: JSON.stringify({ dealId, winner }) }),
  events: (q: { dealId?: string; contract?: string; topic?: string; limit?: number }) =>
    call<{ events: Array<{ id: string; ledger: number; tx: string; contract: string; topic: string; dealId: string | null; value: Record<string, unknown>; at: string }> }>(`/events?${new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]))}`),
  pushKey: () => call<{ publicKey: string }>("/push/key"),
  pushSubscribe: (dealId: string, subscription: { endpoint: string; keys: { p256dh: string; auth: string } }) =>
    call<{ ok: boolean }>("/push/subscribe", { method: "POST", body: JSON.stringify({ dealId, subscription }) }),
  rate: () => call<{ source: string; url: string; date: string; centralKobo: number; indicative: true }>("/rate"),
  sell: () => call<{ ready: boolean; adId: number | null; error: string | null; rateKobo: string; payerLast4: string; inboxDomain: string }>("/sell"),
  sellJob: (dealId: string) => call<SellJob>(`/sell/${dealId}`),
  sellNudge: (dealId: string) => call<{ ok: boolean }>(`/sell/${dealId}/nudge`, { method: "POST" }),
  demoPlatforms: () => call<DemoPlatforms>("/demo/platforms"),
  demoOpen: (p: "a" | "b", naira: number, merchant: DemoMerchant = "desk") => call<{ order: AttestOrder; amount: string; reference: string | null }>(`/demo/platforms/${p}/orders`, { signal: SLOW(), method: "POST", body: JSON.stringify({ naira, merchant }) }),
  /** A genuine payment needs the buyer's TestBank token and comes out of its balance; a forged alert costs nothing. */
  demoPay: (p: "a" | "b", id: string, tamper = false, token?: string) =>
    call<{ jobId: string; balanceKobo?: string }>(`/demo/platforms/${p}/orders/${id}/pay`, { method: "POST", body: JSON.stringify({ tamper, ...(token ? { token } : {}) }) }),
  /** An order paid into the visitor's own bank account. Only a salted hash of their address is sent. */
  ownOrder: (p: "a" | "b", b: { bank: string; naira: number; emailHash: string; last4: number }) => call<{ order: AttestOrder }>(`/demo/platforms/${p}/own-orders`, { signal: SLOW(), method: "POST", body: JSON.stringify(b) }),
  ownProof: (p: "a" | "b", id: string, b: { proof: string; publicInputs: string }) => call<{ tx: string }>(`/demo/platforms/${p}/orders/${id}/proof`, { signal: SLOW(), method: "POST", body: JSON.stringify(b) }),
  demoOrder: (p: "a" | "b", id: string) => call<DemoOrderState>(`/demo/platforms/${p}/orders/${id}`),
  demoReuse: (p: "a" | "b", id: string) => call<{ reuse: NonNullable<DemoOrderState["reuse"]> }>(`/demo/platforms/${p}/orders/${id}/reuse`, { signal: SLOW(), method: "POST" }),
  publishReceipt: (b: { circuit: string; proof: string; publicInputs: string }) =>
    call<{ id: string; sameAlert: string[] }>("/receipts", { method: "POST", body: JSON.stringify(b) }),
  receipt: (id: string) => call<{ id: string; circuit: string; proof: string; publicInputs: string; createdAt: string; sameAlert: string[] }>(`/receipts/${id}`),
  origin: () => call<{ ads: { ours: number; notOurs: number }; deals: { ours: number; notOurs: number; scanned: number }; platformOrders: { ours: number; notOurs: number }; platformProofs: number; ourAddresses: Record<string, string>; note: string }>("/stats/origin"),
  offchain: () => call<{ forgedBlocked: number; released: number; held: number; proofs: number; avgProveMs: number | null; receipts?: number; note: string }>("/stats/offchain"),
};

/** Indicative naira rate (CBN official). Display only; null when unavailable. */
export function useRate() {
  return useQuery({ queryKey: ["rate"], queryFn: () => api.rate().catch(() => null), staleTime: 30 * 60_000, retry: 0 });
}

export function useDesk() {
  return useQuery({ queryKey: ["desk"], queryFn: api.desk, refetchInterval: 30_000, retry: 1 });
}

/** `poll` may look at the latest jobs, e.g. keep polling while one is still running. */
export function useDealJobs(dealId: string | null, poll: boolean | ((data: { jobs: TellerJob[] } | undefined) => boolean)) {
  return useQuery({
    queryKey: ["jobs", dealId],
    queryFn: () => api.jobs(dealId!),
    enabled: !!dealId,
    refetchInterval: (q) => ((typeof poll === "function" ? poll(q.state.data) : poll) ? 1_200 : false),
    retry: 1,
  });
}
