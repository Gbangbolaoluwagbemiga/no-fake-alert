"use client";

import { useQuery } from "@tanstack/react-query";
import { API_URL } from "./config";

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
}

export type JobStep =
  | { step: "received"; at: number }
  | { step: "dkim"; at: number; ok: boolean; reason?: string }
  | { step: "parsed"; at: number; amountKobo: string; reference: string | null; last4: string }
  | { step: "matched"; at: number; dealId: string }
  | { step: "proving"; at: number }
  | { step: "proved"; at: number; witnessMs: number; proveMs: number }
  | { step: "submitted"; at: number; tx: string }
  | { step: "held" | "rejected" | "failed"; at: number; reason: string };

export interface TellerJob {
  id: string;
  outcome: "running" | "released" | "rejected" | "held" | "failed";
  tx: string | null;
  steps: JobStep[];
  tampered?: boolean;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`${API_URL}${path}`, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
  } catch {
    throw new Error("Can't reach the No Fake Alert API right now. Please try again.");
  }
  const body = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(body.error ?? `Request failed (${r.status})`);
  return body;
}

export const api = {
  desk: () => call<DeskInfo>("/desk"),
  pay: (dealId: string, tamper = false) => call<{ jobId: string; amount: string; reference: string }>("/testbank/pay", { method: "POST", body: JSON.stringify({ dealId, tamper }) }),
  jobs: (dealId: string) => call<{ jobs: TellerJob[] }>(`/deals/${dealId}/jobs`),
  faucet: (address: string) => call<{ tx: string; usdc: number }>("/faucet", { method: "POST", body: JSON.stringify({ address }) }),
  alert: (b: { to: string; amountKobo: string; last4: string; senderName: string; narration: string; tamper: boolean }) =>
    call<{ eml: string; amount: string }>("/testbank/alert", { method: "POST", body: JSON.stringify(b) }),
  offchain: () => call<{ forgedBlocked: number; released: number; held: number; proofs: number; avgProveMs: number | null; note: string }>("/stats/offchain"),
};

export function useDesk() {
  return useQuery({ queryKey: ["desk"], queryFn: api.desk, refetchInterval: 30_000, retry: 1 });
}

export function useDealJobs(dealId: string | null, poll: boolean) {
  return useQuery({ queryKey: ["jobs", dealId], queryFn: () => api.jobs(dealId!), enabled: !!dealId, refetchInterval: poll ? 1_200 : false, retry: 1 });
}
