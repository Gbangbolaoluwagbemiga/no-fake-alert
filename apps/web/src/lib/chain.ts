"use client";

import { useQuery } from "@tanstack/react-query";
import { findDealEventTx, reader, type AdView, type DealView, type escrow } from "@nofakealert/sdk";

type Reputation = escrow.Reputation;
import { NET } from "./config";
import { timedMethods } from "./timeout";

/** Read-only chain access for the pages. Each read gets 25 s, then the next poll retries. */
export const chain = timedMethods(reader(NET), 25_000, "Stellar testnet");

export function useAds() {
  return useQuery({ queryKey: ["ads"], queryFn: () => chain.ads(), refetchInterval: 20_000 });
}

export function useDeal(id: bigint | null, live = true) {
  return useQuery({
    queryKey: ["deal", id?.toString()],
    queryFn: () => chain.deal(id!),
    enabled: id !== null,
    refetchInterval: live ? 4_000 : false,
  });
}

export function useRecentDeals(limit = 100) {
  return useQuery({ queryKey: ["deals", limit], queryFn: () => chain.recentDeals(limit), refetchInterval: 15_000 });
}

export function useReputation(merchant: string | undefined) {
  return useQuery({ queryKey: ["rep", merchant], queryFn: () => chain.reputation(merchant!), enabled: !!merchant });
}

export interface Stats {
  deals: number;
  /** Releases proven by a bank credit alert (reputation.verified_trades, summed over merchants). */
  verified: number;
  /** Settled volume of every kind (proof, manual, default, ruling), in asset units. */
  volume: bigint;
  /** Mean seconds from deal opened to proof release, over proof releases. */
  meanReleaseSecs: number | null;
  merchants: number;
  disputes: number;
  open: number;
}

export function computeStats(deals: DealView[], ads: AdView[], reps: Reputation[]): Stats {
  const verified = reps.reduce((s, r) => s + r.verified_trades, 0);
  const secs = reps.reduce((s, r) => s + Number(r.release_secs_total), 0);
  return {
    deals: deals.length,
    verified,
    volume: reps.reduce((s, r) => s + r.volume, 0n),
    meanReleaseSecs: verified ? secs / verified : null,
    merchants: new Set(ads.map((a) => a.merchant)).size,
    disputes: reps.reduce((s, r) => s + r.disputes, 0),
    open: deals.filter((d) => d.state < 3).length,
  };
}

export function useStats() {
  const deals = useRecentDeals(200);
  const ads = useAds();
  const merchants = [...new Set((ads.data ?? []).map((a) => a.merchant))].sort();
  const reps = useQuery({
    queryKey: ["reps", merchants.join(",")],
    queryFn: () => Promise.all(merchants.map((m) => chain.reputation(m))),
    enabled: ads.isSuccess,
    refetchInterval: 20_000,
  });
  return {
    isLoading: deals.isLoading || ads.isLoading || reps.isLoading,
    failed: [deals, ads, reps].some((q) => q.data === undefined && q.errorUpdateCount > 0),
    data: deals.data && ads.data && reps.data ? computeStats(deals.data, ads.data, reps.data) : undefined,
  };
}

/** The release tx: from Teller's job if we have it, otherwise from the escrow's DealReleased event. */
export function useReleaseTx(deal: DealView | undefined, known: string | null | undefined) {
  const q = useQuery({
    queryKey: ["release-tx", deal?.id.toString()],
    queryFn: () => findDealEventTx(deal!.id, "deal_released", Number(deal!.settled_at)),
    enabled: !!deal && deal.state === 3 && !known,
    staleTime: Infinity,
  });
  return known ?? q.data ?? null;
}

/** USDC balance of any address (C-addresses included), read by simulation: no account or fee needed. */
/** Balance of any token contract (SAC) for a G- or C-address; 0 if none. */
export async function tokenBalance(addr: string, token: string) {
  const { Contract, nativeToScVal, rpc, scValToNative, TransactionBuilder, Account } = await import("@stellar/stellar-sdk");
  const server = new rpc.Server(NET.rpcUrl);
  const tx = new TransactionBuilder(new Account("GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF", "0"), { fee: "100", networkPassphrase: NET.networkPassphrase })
    .addOperation(new Contract(token).call("balance", nativeToScVal(addr, { type: "address" }))).setTimeout(30).build();
  const sim = await server.simulateTransaction(tx);
  return rpc.Api.isSimulationSuccess(sim) && sim.result ? BigInt(scValToNative(sim.result.retval)) : 0n;
}

export async function usdcBalance(addr: string) {
  const { Contract, nativeToScVal, rpc, scValToNative, TransactionBuilder, Account } = await import("@stellar/stellar-sdk");
  const server = new rpc.Server(NET.rpcUrl);
  const tx = new TransactionBuilder(new Account("GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF", "0"), { fee: "100", networkPassphrase: NET.networkPassphrase })
    .addOperation(new Contract(NET.contracts.usdc).call("balance", nativeToScVal(addr, { type: "address" }))).setTimeout(30).build();
  const sim = await server.simulateTransaction(tx);
  return rpc.Api.isSimulationSuccess(sim) && sim.result ? BigInt(scValToNative(sim.result.retval)) : 0n;
}
