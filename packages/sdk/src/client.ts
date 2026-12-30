import { Client as EscrowClient } from "./generated/escrow";
import { Client as RegistryClient } from "./generated/registry";
import { Client as VerifierClient } from "./generated/verifier";
import { Client as ArbitrationClient } from "./generated/arbitration";
import { Client as MatchFundClient, type Campaign, type Pledge } from "./generated/match_fund";
import { Client as AttestClient } from "./generated/attest";
import type { Ad, Deal, Reputation } from "./generated/escrow";
import { TESTNET, type NfaNetwork } from "./network";
import { readEach, retryReads } from "./busy";
import { buildingUnsimulated } from "./feebump";

/** Options for write calls: who signs (`publicKey`) and how (`signTransaction`, e.g. a wallet or passkey kit). */
export interface Signer {
  publicKey?: string;
  signTransaction?: ConstructorParameters<typeof EscrowClient>[0]["signTransaction"];
  signAuthEntry?: ConstructorParameters<typeof EscrowClient>[0]["signAuthEntry"];
  /** false: calls return unsimulated, for a submitter that simulates itself (the web's passkey wallet). */
  simulate?: boolean;
}

/**
 * While `sendWithFeeBumpFallback` rebuilds a call (feebump.ts), method calls on these clients
 * skip simulation, so the call's contract, method, arguments and signer can be recovered.
 * Otherwise the clients behave exactly as generated.
 */
function unsimulatedWhenRebuilding<C extends object>(c: C): C {
  return new Proxy(c, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver) as unknown;
      if (typeof v !== "function" || !buildingUnsimulated()) return v;
      const fn = v as (...a: unknown[]) => unknown;
      // stellar-sdk gives functions without inputs a one-parameter method `(options)`.
      const noArgs = fn.length === 1;
      return noArgs
        ? (opts?: object) => fn.call(target, { ...opts, simulate: false })
        : (args: unknown, opts?: object) => fn.call(target, args, { ...opts, simulate: false });
    },
  });
}

export function clients(net: NfaNetwork = TESTNET, signer: Signer = {}) {
  const base = { rpcUrl: net.rpcUrl, networkPassphrase: net.networkPassphrase, ...signer };
  const w = unsimulatedWhenRebuilding;
  return {
    escrow: w(new EscrowClient({ ...base, contractId: net.contracts.escrow })),
    registry: w(new RegistryClient({ ...base, contractId: net.contracts.registry })),
    verifier: w(new VerifierClient({ ...base, contractId: net.contracts.verifier })),
    arbitration: w(new ArbitrationClient({ ...base, contractId: net.contracts.arbitration })),
    matchFund: w(new MatchFundClient({ ...base, contractId: net.contracts.matchFund })),
    attest: w(new AttestClient({ ...base, contractId: net.contracts.attest })),
  };
}

/** Unwraps a contract `Result` from a simulated read, throwing its error. */
function ok<T>(r: { isOk(): boolean; unwrap(): T; unwrapErr(): { message: string } } | T): T {
  if (r && typeof r === "object" && "isOk" in r && typeof (r as { isOk: unknown }).isOk === "function") {
    const res = r as { isOk(): boolean; unwrap(): T; unwrapErr(): { message: string } };
    if (!res.isOk()) throw new Error(res.unwrapErr().message);
    return res.unwrap();
  }
  return r as T;
}

export interface AdView extends Ad { id: number }
export interface DealView extends Deal { id: bigint }
export interface CampaignView extends Campaign { id: number }
export interface PledgeView extends Pledge { id: bigint }

/** Read-only views. Each call is a simulation: no signature, no fee. */
export function reader(net: NfaNetwork = TESTNET) {
  const { escrow, registry, arbitration, matchFund } = clients(net);
  return retryReads({
    /** Escrow config: windows, bond rules, assets. */
    async config() { return ok((await escrow.config()).result); },
    async canFinalizeDefault(deal_id: bigint) { return ok((await escrow.can_finalize_default({ deal_id })).result); },
    async arbiters() { return (await arbitration.arbiters()).result; },
    async adCount() { return (await escrow.ad_count()).result; },
    async dealCount() { return (await escrow.deal_count()).result; },
    async ad(id: number): Promise<AdView> { return { ...ok((await escrow.get_ad({ ad_id: id })).result), id }; },
    async deal(id: bigint | number): Promise<DealView> {
      const deal_id = BigInt(id);
      return { ...ok((await escrow.get_deal({ deal_id })).result), id: deal_id };
    },
    /** The ad's staking tier: 1-based tier, its per-deal cap, and the reserve for the next tier. */
    async adTier(id: number) { return ok((await escrow.ad_tier({ ad_id: id })).result); },
    async reputation(merchant: string): Promise<Reputation> { return (await escrow.get_reputation({ merchant })).result; },
    async tellerLastSeen(merchant: string) { return (await escrow.teller_last_seen({ merchant })).result; },
    async ads(): Promise<AdView[]> {
      const n = await this.adCount();
      return readEach(Array.from({ length: n }, (_, i) => i), (i) => this.ad(i));
    },
    /** The most recent `limit` deals, newest first. */
    async recentDeals(limit = 50): Promise<DealView[]> {
      const n = Number(await this.dealCount());
      const ids = Array.from({ length: Math.min(n, limit) }, (_, i) => n - 1 - i);
      return readEach(ids, (i) => this.deal(i));
    },
    async banks() { return (await registry.banks()).result; },
    async keys(bank_id: string) { return (await registry.keys({ bank_id })).result; },
    async campaignCount() { return (await matchFund.campaign_count()).result; },
    async pledgeCount() { return (await matchFund.pledge_count()).result; },
    async campaign(id: number): Promise<CampaignView> { return { ...ok((await matchFund.campaign({ campaign_id: id })).result), id }; },
    async pledge(id: bigint | number): Promise<PledgeView> { return { ...ok((await matchFund.pledge_info({ pledge_id: BigInt(id) })).result), id: BigInt(id) }; },
    async openDisputes() { return (await arbitration.open_disputes()).result; },
    async dispute(deal_id: bigint) { return ok((await arbitration.dispute({ deal_id })).result); },
  });
}
