import { nativeToScVal, rpc, scValToNative } from "@stellar/stellar-sdk";
import { TESTNET, type NfaNetwork } from "./network";

/**
 * Finds the transaction that emitted an escrow event for a deal, e.g. "deal_released".
 * Uses RPC getEvents, so it only reaches back as far as the RPC's event retention
 * (about a week on testnet); older lookups return null and the indexer is the source.
 */
export async function findDealEvent(dealId: bigint, topic: string, aroundUnix: number, net: NfaNetwork = TESTNET): Promise<{ txHash: string; ledger: number; value: Record<string, unknown> } | null> {
  const server = new rpc.Server(net.rpcUrl);
  const latest = await server.getLatestLedger();
  const ledgersAgo = Math.max(0, Math.floor((Date.now() / 1000 - aroundUnix) / 5));
  const startLedger = Math.max(1, latest.sequence - ledgersAgo - 120);
  const t = nativeToScVal(topic, { type: "symbol" }).toXDR("base64");
  const id = nativeToScVal(dealId, { type: "u64" }).toXDR("base64");
  // Events carry 2 or 3 topics (name, deal id, maybe merchant); match both shapes.
  const topics = [[t, id], [t, id, "*"]];
  try {
    const res = await server.getEvents({ startLedger, filters: [{ type: "contract", contractIds: [net.contracts.escrow], topics }], limit: 10 });
    const e = res.events[0];
    return e ? { txHash: e.txHash, ledger: e.ledger, value: scValToNative(e.value) as Record<string, unknown> } : null;
  } catch {
    return null;
  }
}

export async function findDealEventTx(dealId: bigint, topic: string, aroundUnix: number, net: NfaNetwork = TESTNET): Promise<string | null> {
  const server = new rpc.Server(net.rpcUrl);
  const latest = await server.getLatestLedger();
  const ledgersAgo = Math.max(0, Math.floor((Date.now() / 1000 - aroundUnix) / 5));
  const startLedger = Math.max(1, latest.sequence - ledgersAgo - 120);
  const topics = [[
    nativeToScVal(topic, { type: "symbol" }).toXDR("base64"),
    nativeToScVal(dealId, { type: "u64" }).toXDR("base64"),
    "*",
  ]];
  try {
    const res = await server.getEvents({ startLedger, filters: [{ type: "contract", contractIds: [net.contracts.escrow], topics }], limit: 10 });
    return res.events[0]?.txHash ?? null;
  } catch {
    return null;
  }
}

