import { CCTP_TESTNET, isFeeOverflow, sendHostFunctionWithFeeBump, whileBusy } from "@nofakealert/sdk";
import { createHmac } from "node:crypto";
import { Address, Keypair, Operation, Transaction, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import type { NfaNetwork } from "@nofakealert/sdk";
import { limiter } from "./ratelimit";
import { MAX_UNPAID_DEALS, type unpaidDealLimit } from "./unpaid-deals";

/**
 * Fee relayer for passkey smart accounts (T22). The client sends a host function and its
 * already-signed auth entries; the relayer wraps them in a transaction it pays for. It can't
 * change what is authorised (the signatures cover the call), so the risks are spending its
 * XLM and spam, handled by: an allowlist of contracts and functions, smart-wallet deployment
 * only of the audited account WASM, per-IP / per-account / per-deal rate limits, a fee cap,
 * and one submission at a time. A buyer may hold only a few unpaid deals open (T55).
 */

/** stellar-accounts v0.8.0 smart account, the only WASM the relayer will deploy. */
export const ACCOUNT_WASM = "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1";

const ESCROW_FNS = new Set([
  "take_ad", "create_ad", "deposit_liquidity", "withdraw_liquidity", "deposit_bond_reserve", "withdraw_bond_reserve",
  "set_ad_active", "set_teller_signer", "release_with_proof", "release_manual", "claim_paid", "flag_not_received",
  "match_bond", "refund_expired", "finalize_default", "escalate_to_arbiter",
]);
const ARBITRATION_FNS = new Set(["submit_evidence", "rule", "default_ruling", "reassign"]);
/** Naira Match Fund: donors pledge, anyone settles with a proof. Campaign creation and close are not sponsored. */
const FUND_FNS = new Set(["pledge", "settle"]);
/**
 * nfa-attest: platforms open and cancel their own orders (their signature is in the auth
 * entries); anyone relays a proof. Sponsored so a platform or Teller needs no XLM to start.
 */
const ATTEST_FNS = new Set(["open_order", "cancel_order", "submit_proof"]);
const DEAL_FNS = new Set(["release_with_proof", "release_manual", "claim_paid", "flag_not_received", "match_bond", "refund_expired", "finalize_default", "escalate_to_arbiter"]);

/** The fee cap per sponsored transaction, in stroops (2 XLM). */
export const MAX_FEE = 20_000_000;
/**
 * Testnet only: 1,500 XLM. In December 2026 testnet's contract state passed its 7 GB target and
 * rent for a new ledger entry rose into the hundreds of XLM, so a deal or order costs far more
 * than 2 XLM there. Testnet XLM is free (friendbot) and the per-IP, per-caller and per-deal limits
 * below still bound how much anyone can spend (T22). Every other network keeps MAX_FEE.
 */
export const TESTNET_MAX_FEE = 15_000_000_000n;
export const sponsoredFeeCap = (net: NfaNetwork): bigint => (net.name === "testnet" ? TESTNET_MAX_FEE : BigInt(MAX_FEE));

export type Verdict = { ok: true; kind: string; dealId?: string; caller?: string } | { ok: false; reason: string };

/** Decides whether a host function may be sponsored. Pure: unit-tested. */
export function checkHostFunction(func: xdr.HostFunction, net: NfaNetwork): Verdict {
  if (func.type === "hostFunctionTypeInvokeContract") {
    const ic = func.invokeContract;
    const target = Address.fromScAddress(ic.contractAddress).toString();
    const fn = ic.functionName.toString();
    const args = ic.args;
    const allowed = (target === net.contracts.escrow && ESCROW_FNS.has(fn)) || (target === net.contracts.arbitration && ARBITRATION_FNS.has(fn)) || (target === net.contracts.matchFund && FUND_FNS.has(fn)) || (target === net.contracts.attest && ATTEST_FNS.has(fn));
    if (!allowed) return { ok: false, reason: `not sponsored: ${fn} on ${target.slice(0, 6)}…` };
    const v: Verdict = { ok: true, kind: fn };
    if (DEAL_FNS.has(fn) && args[0]) v.dealId = String(scValToNative(args[0]));
    if (fn === "take_ad" && args[1]) v.caller = String(scValToNative(args[1]));
    if (fn === "create_ad" && args[0]) v.caller = String(scValToNative(args[0]));
    if (target === net.contracts.matchFund && fn === "pledge" && args[1]) v.caller = String(scValToNative(args[1]));
    if (target === net.contracts.attest && args[0]) {
      const platform = String(scValToNative(args[0]));
      v.caller = platform;
      // The per-deal cap applies per order: proof retries for one order can't drain the relayer.
      if (fn === "submit_proof" && args[1]) v.dealId = `attest:${platform}:${Buffer.from(scValToNative(args[1]) as Uint8Array).toString("hex")}`;
    }
    return v;
  }
  if (func.type === "hostFunctionTypeCreateContractV2" || func.type === "hostFunctionTypeCreateContract") {
    const exe = func.type === "hostFunctionTypeCreateContractV2" ? func.createContractV2.executable : func.createContract.executable;
    if (exe.type !== "contractExecutableWasm") return { ok: false, reason: "only WASM contracts can be deployed" };
    // XDR of a wasm executable: 4-byte discriminant, then the 32-byte hash.
    const hash = Buffer.from(exe.toXDR()).subarray(4).toString("hex");
    return hash === ACCOUNT_WASM ? { ok: true, kind: "deploy_smart_account" } : { ok: false, reason: "only the passkey smart account can be deployed" };
  }
  return { ok: false, reason: "unsupported host function" };
}

export function relayerKeypair(seedSecret: string, channel = 0) {
  return Keypair.fromRawEd25519Seed(createHmac("sha256", seedSecret).update(channel === 0 ? "nfa-relayer" : `nfa-relayer-${channel}`).digest());
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Inclusion-fee bounds in stroops: never the bare minimum, never more than 0.01 XLM. */
export const MIN_INCLUSION_FEE = 1_000;
export const MAX_INCLUSION_FEE = 100_000;

/**
 * The inclusion fee to bid: the network's recent 90th percentile for Soroban transactions,
 * within bounds. Bidding the minimum (100 stroops) let busy-ledger transactions sit in the
 * queue until their 60 s timebound passed and drop, while the relayer had already answered
 * "PENDING": the browser then waited on a hash that never landed.
 */
export function inclusionFee(p90?: string | number): number {
  const n = Number(p90);
  if (!Number.isFinite(n) || n <= 0) return MIN_INCLUSION_FEE;
  return Math.min(MAX_INCLUSION_FEE, Math.max(MIN_INCLUSION_FEE, Math.ceil(n * 1.5)));
}

/**
 * Waits for a sent transaction's final outcome. SUCCESS and FAILED are final; NOT_FOUND past
 * the transaction's timebound means it expired unseen and can be rebuilt and sent again.
 */
export async function awaitOutcome(get: () => Promise<{ status: string }>, maxMs: number, pollMs = 1_000, now = () => Date.now()): Promise<"SUCCESS" | "FAILED" | "EXPIRED"> {
  const until = now() + maxMs;
  for (;;) {
    const r = await get().catch(() => ({ status: "NOT_FOUND" }));
    if (r.status === "SUCCESS") return "SUCCESS";
    if (r.status === "FAILED") return "FAILED";
    if (now() >= until) return "EXPIRED";
    await sleep(pollMs);
  }
}

/**
 * Whether to rebuild and send again. A failed transaction changed nothing, so the caller's signed
 * auth (and its nonce) is still good. The usual cause is two people opening a deal at once: the
 * second one's simulation names the deal id the first just took. A fresh simulation picks the next
 * id, and a call that can't succeed is refused there instead of being sent again.
 */
export const sendAgain = (outcome: "FAILED" | "EXPIRED", attempt: number) => attempt < (outcome === "FAILED" ? 3 : 2);

/** The timebound the relayer sets, and how long past it a NOT_FOUND means "expired". */
const TX_TIMEOUT_S = 60;
const EXPIRY_GRACE_MS = 15_000;

/**
 * A channel: one fee-paying account that submits one transaction at a time and waits for it
 * to land before the next, because Stellar accepts only one pending transaction per source
 * account (others get TRY_AGAIN_LATER). Several channels serve concurrent users.
 */
function channel(server: rpc.Server, net: NfaNetwork, kp: Keypair) {
  let tail: Promise<unknown> = Promise.resolve();
  let pending = 0;
  async function run(func: xdr.HostFunction, auth: xdr.SorobanAuthorizationEntry[], attempt = 1): Promise<string> {
    const account = await whileBusy(() => server.getAccount(kp.publicKey()));
    const stats = await server.getFeeStats().catch(() => null);
    const tx = new TransactionBuilder(account, { fee: String(inclusionFee(stats?.sorobanInclusionFee.p90)), networkPassphrase: net.networkPassphrase })
      .addOperation(Operation.invokeHostFunction({ func, auth }))
      .setTimeout(TX_TIMEOUT_S)
      .build();
    const cap = sponsoredFeeCap(net);
    let prepared: Transaction;
    try {
      prepared = await whileBusy(() => server.prepareTransaction(tx));
    } catch (e) {
      if (!isFeeOverflow(e)) throw e;
      // Above the uint32 fee field: send it as a fee-bump paid by this channel, under the same cap.
      try {
        return (await sendHostFunctionWithFeeBump(net, kp, func, auth, { maxFeeStroops: cap })).hash;
      } catch (err) {
        if ((err as { code?: string }).code === "FEE_LIMIT_EXCEEDED") throw Object.assign(new Error("fee above the sponsorship cap"), { code: "FEE_LIMIT_EXCEEDED" });
        throw Object.assign(new Error(`the network rejected the transaction (${String((err as Error).message).slice(0, 120)})`), { code: "ONCHAIN_FAILED" });
      }
    }
    if (BigInt(prepared.fee) > cap) throw Object.assign(new Error("fee above the sponsorship cap"), { code: "FEE_LIMIT_EXCEEDED" });
    prepared.sign(kp);
    let sent = await server.sendTransaction(prepared);
    for (let i = 0; sent.status === "TRY_AGAIN_LATER" && i < 10; i++) { await sleep(1500); sent = await server.sendTransaction(prepared); }
    if (sent.status !== "PENDING" && sent.status !== "DUPLICATE") {
      const code = String((sent.errorResult as { result?: { type?: string } } | undefined)?.result?.type ?? sent.status);
      throw Object.assign(new Error(`the network rejected the transaction (${code})`), { code: "ONCHAIN_FAILED" });
    }
    // Hold the channel until the tx is final, so the next one gets a fresh sequence, and only
    // ever answer with a hash that is in a ledger: success, a clear failure, or one fresh retry.
    const outcome = await awaitOutcome(() => server.getTransaction(sent.hash), TX_TIMEOUT_S * 1000 + EXPIRY_GRACE_MS);
    if (outcome === "SUCCESS") return sent.hash;
    if (sendAgain(outcome, attempt)) return run(func, auth, attempt + 1);
    if (outcome === "FAILED") throw Object.assign(new Error("the transaction failed on-chain"), { code: "ONCHAIN_FAILED" });
    throw Object.assign(new Error("the network didn't include the transaction in time; try again"), { code: "ONCHAIN_FAILED" });
  }
  return {
    address: kp.publicKey(),
    get load() { return pending; },
    submit(func: xdr.HostFunction, auth: xdr.SorobanAuthorizationEntry[]): Promise<string> {
      pending++;
      const p = tail.catch(() => {}).then(() => run(func, auth));
      tail = p;
      return p.finally(() => { pending--; });
    },
  };
}

export function createRelayer(net: NfaNetwork, seedSecret: string, log: (m: string, d?: Record<string, unknown>) => void, channels = 4, unpaidDeals?: ReturnType<typeof unpaidDealLimit>) {
  const server = new rpc.Server(net.rpcUrl);
  const perIp = limiter(40, 60 * 60_000);
  const perCaller = limiter(15, 60 * 60_000);
  const perDeal = limiter(8, 24 * 60 * 60_000);
  const pool = Array.from({ length: channels }, (_, i) => channel(server, net, relayerKeypair(seedSecret, i)));

  const submit = (func: xdr.HostFunction, auth: xdr.SorobanAuthorizationEntry[]) => {
    const ch = pool.reduce((a, b) => (b.load < a.load ? b : a));
    return Promise.race([
      ch.submit(func, auth),
      // Two attempts of up to ~75 s each, plus simulation.
      new Promise<never>((_, rej) => setTimeout(() => rej(Object.assign(new Error("relayer timed out talking to the network"), { code: "SIMULATION_FAILED" })), 180_000)),
    ]);
  };

  const returnedDealId = async (hash: string) => {
    const r = await server.getTransaction(hash).catch(() => null);
    return r?.status === "SUCCESS" && r.returnValue ? String(scValToNative(r.returnValue)) : undefined;
  };

  return {
    addresses: pool.map((c) => c.address),
    /**
     * Submits Circle's `mint_and_forward` for an attested CCTP transfer. It needs no signature
     * (the hook data in Circle's signed message fixes who receives the USDC), so the relayer
     * only pays the fee; callers must check the message first (checkCctpForRecipient).
     */
    async mintAndForward(message: string, attestation: string) {
      const bytes = (h: string) => nativeToScVal(Buffer.from(h.replace(/^0x/, ""), "hex"), { type: "bytes" });
      const func = xdr.HostFunction.hostFunctionTypeInvokeContract(new xdr.InvokeContractArgs({
        contractAddress: Address.fromString(CCTP_TESTNET.forwarder).toScAddress(),
        functionName: "mint_and_forward",
        args: [bytes(message), bytes(attestation)],
      }));
      return submit(func, []);
    },
    /** Handles one SAK relayer request body. Returns the JSON response and HTTP status. */
    async handle(body: unknown, ip: string): Promise<{ status: number; json: Record<string, unknown> }> {
      const fail = (status: number, code: string, message: string) => ({ status, json: { success: false, error: code, message } });
      const b = body as { func?: unknown; auth?: unknown; xdr?: unknown };
      if (typeof b?.func !== "string" || !Array.isArray(b.auth)) return fail(400, "INVALID_PARAMS", "Send { func, auth } as base64 XDR.");
      let func: xdr.HostFunction;
      let auth: xdr.SorobanAuthorizationEntry[];
      try {
        func = xdr.HostFunction.fromXDR(b.func, "base64");
        auth = (b.auth as string[]).map((a) => xdr.SorobanAuthorizationEntry.fromXDR(a, "base64"));
      } catch {
        return fail(400, "INVALID_XDR", "Malformed XDR.");
      }
      const v = checkHostFunction(func, net);
      if (!v.ok) return fail(403, "UNAUTHORIZED", v.reason);
      const lims = [perIp(ip), ...(v.caller ? [perCaller(v.caller)] : []), ...(v.dealId ? [perDeal(v.dealId)] : [])];
      const blocked = lims.find((l) => !l.ok);
      if (blocked) return fail(429, "POOL_CAPACITY", `Sponsorship limit reached. Try again in ${blocked.retryAfter}s.`);
      try {
        const open = async () => {
          const hash = await submit(func, auth);
          // take_ad returns the deal id; the limit counts it before the indexer has stored it.
          const dealId = v.kind === "take_ad" ? await returnedDealId(hash) : undefined;
          return { hash, ...(dealId ? { dealId } : {}) };
        };
        const done = v.kind === "take_ad" && v.caller && unpaidDeals ? await unpaidDeals.run(v.caller, open) : await open();
        if (!done) return fail(429, "OPEN_DEAL_LIMIT", `You already have ${MAX_UNPAID_DEALS} unpaid deals. Pay one, or wait for one to expire, before opening another.`);
        const { hash } = done;
        log("relayed", { kind: v.kind, deal: v.dealId, hash });
        return { status: 200, json: { success: true, data: { hash, status: "SUCCESS" } } };
      } catch (e) {
        const err = e as { code?: string; message?: string };
        log("relay failed", { kind: v.kind, error: String(err.message).slice(0, 200) });
        return fail(400, err.code ?? "SIMULATION_FAILED", String(err.message ?? "simulation failed").slice(0, 300));
      }
    },
  };
}
