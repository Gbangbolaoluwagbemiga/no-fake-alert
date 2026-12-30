import { rpc, scValToNative, type xdr } from "@stellar/stellar-sdk";
import type { NfaNetwork } from "@nofakealert/sdk";
import { errMsg } from "./err";

export interface IndexedEvent {
  id: string;
  ledger: number;
  tx: string;
  contract: string;
  topic: string;
  dealId: string | null;
  value: unknown;
  at: string;
}

/** JSON-safe form of a decoded ScVal: bigints as strings, bytes as hex. */
export function plain(v: unknown): unknown {
  if (typeof v === "bigint") return v.toString();
  if (v instanceof Uint8Array) return Buffer.from(v).toString("hex");
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v;
}

export function decodeEvent(e: { id: string; ledger: number; txHash: string; contractId?: { toString(): string } | string; topic: xdr.ScVal[]; value: xdr.ScVal; ledgerClosedAt: string }, names: Record<string, string>): IndexedEvent {
  const topics = e.topic.map((t) => scValToNative(t));
  const contract = String(e.contractId ?? "");
  const second = topics[1];
  return {
    id: e.id,
    ledger: e.ledger,
    tx: e.txHash,
    contract: names[contract] ?? contract,
    topic: String(topics[0]),
    // Escrow and arbitration events carry the deal id second; the match fund's are campaign ids.
    dealId: typeof second === "bigint" && (names[contract] === "escrow" || names[contract] === "arbitration") ? second.toString() : null,
    value: plain({
      ...(typeof scValToNative(e.value) === "object" ? (scValToNative(e.value) as object) : { value: scValToNative(e.value) }),
      ...(names[contract] === "registry" && second !== undefined ? { key: plain(second) } : {}),
      // nfa-attest events carry (platform, order id) as topics; keep them on the record for lookups and webhooks.
      ...(names[contract] === "attest" ? { platform: String(second), order_id: plain(topics[2]) } : {}),
    }),
    at: e.ledgerClosedAt,
  };
}

export interface EventSink {
  cursor(): Promise<string | null>;
  save(events: IndexedEvent[], cursor: string): Promise<void>;
  eventCount(): Promise<number>;
}

/**
 * Polls RPC getEvents for our contracts and stores every event. Idempotent (events are
 * keyed by their RPC id) and resumable from the stored cursor; on first run it starts at the
 * oldest ledger the RPC still retains.
 */
export function startIndexer(
  net: NfaNetwork,
  sink: EventSink,
  log: (m: string, d?: Record<string, unknown>) => void,
  everyMs = 6_000,
  /** Called with each newly stored batch (e.g. push notifications). Errors are logged, never fatal. */
  onEvents?: (events: IndexedEvent[]) => Promise<unknown>,
  /** Called before the cursor moves past a batch. If it throws, the batch is read again. */
  beforeSave?: (events: IndexedEvent[]) => Promise<unknown>,
  decode: typeof decodeEvent = decodeEvent,
) {
  const server = new rpc.Server(net.rpcUrl);
  const names: Record<string, string> = {
    [net.contracts.escrow]: "escrow",
    [net.contracts.registry]: "registry",
    [net.contracts.arbitration]: "arbitration",
    [net.contracts.verifier]: "verifier",
    [net.contracts.matchFund]: "matchFund",
    ...(net.contracts.attest ? { [net.contracts.attest]: "attest" } : {}),
  };
  // RPC allows at most 5 contract ids per filter (and 5 filters per request).
  const ids = Object.keys(names);
  const filters = Array.from({ length: Math.ceil(ids.length / 5) }, (_, i) => ({ type: "contract" as const, contractIds: ids.slice(i * 5, i * 5 + 5) }));
  let stopped = false;
  /** `indexed`: events stored, across restarts. `caughtUp`: nothing older is left to read. */
  const state = { indexed: 0, caughtUp: false, lastLedger: 0, error: null as string | null };

  async function tick() {
    const cursor = await sink.cursor();
    const req = cursor
      ? { filters, cursor, limit: 200 }
      : { filters, startLedger: (await server.getHealth()).oldestLedger + 10, limit: 200 };
    const res = await server.getEvents(req as Parameters<typeof server.getEvents>[0]);
    const events = res.events.map((e) => decode(e as never, names));
    if (beforeSave && events.length) await beforeSave(events);
    await sink.save(events, res.cursor);
    if (onEvents && events.length) await onEvents(events).catch((e) => log("indexer hook failed", { error: errMsg(e) }));
    if (events.length || !state.indexed) state.indexed = await sink.eventCount();
    state.caughtUp = events.length < 200;
    state.lastLedger = res.latestLedger;
    return events.length;
  }

  (async () => {
    while (!stopped) {
      try {
        const n = await tick();
        state.error = null;
        if (n >= 200) continue; // catching up
      } catch (e) {
        state.error = String((e as Error).message ?? e).slice(0, 200);
        log("indexer error", { error: state.error });
      }
      await new Promise((r) => setTimeout(r, everyMs));
    }
  })();
  return { state, stop: () => { stopped = true; } };
}
