import { whileBusy } from "./busy";
import { BASE_FEE, Contract, Keypair, Operation, SorobanDataBuilder, Transaction, TransactionBuilder, rpc, xdr } from "@stellar/stellar-sdk";
import type { NfaNetwork } from "./network";

/**
 * A transaction's own fee field is a uint32 (at most ~429 XLM). When the network's rent is high
 * (testnet's in December 2026: its contract state passed the 7 GB target, and rent grows 5,000×
 * past it, so one new persistent entry cost hundreds of XLM), a contract call that creates state
 * can need more than that, and the SDK refuses to build it.
 *
 * Soroban's resource fee is an int64 inside the transaction's Soroban data, and a fee-bump
 * envelope's outer fee is an int64 too. So the inner transaction states the real resource fee
 * and the same account wraps it in a fee bump that pays for it. Authorization doesn't change:
 * the contract sees the same call from the same source.
 */
export const UINT32_FEE_ROOM = 4_000_000_000n;

/** True for the SDK's "Total fee ... exceeds the maximum uint32 value" refusal. */
export const isFeeOverflow = (e: unknown) => /exceeds the maximum uint32/i.test(String((e as Error)?.message ?? e));

type SignTx = (txXdr: string, opts?: { networkPassphrase?: string; address?: string }) => Promise<{ signedTxXdr: string }>;
/** Who pays and signs: a key, or a wallet-style signer (what contract clients take). */
export type FeeBumpSource = Keypair | { publicKey: string; signTransaction: SignTx };

const pubOf = (s: FeeBumpSource) => (s instanceof Keypair ? s.publicKey() : s.publicKey);

async function signed(s: FeeBumpSource, tx: Transaction | ReturnType<typeof TransactionBuilder.buildFeeBumpTransaction>, passphrase: string): Promise<string> {
  if (s instanceof Keypair) { tx.sign(s); return tx.toXDR(); }
  return (await s.signTransaction(tx.toXDR(), { networkPassphrase: passphrase, address: s.publicKey })).signedTxXdr;
}

export interface FeeBumpResult { hash: string; returnValue: xdr.ScVal | null }

/**
 * Sends one host function as a fee-bump transaction paid by `source`. With `auth` null the call
 * is simulated first and the simulation's authorization is attached (calls the source itself
 * authorizes); with `auth` given (already-signed entries, e.g. a passkey's), those are used.
 */
export async function sendHostFunctionWithFeeBump(net: NfaNetwork, source: FeeBumpSource, func: xdr.HostFunction, auth: xdr.SorobanAuthorizationEntry[] | null, opts: { marginPct?: number; maxFeeStroops?: bigint } = {}): Promise<FeeBumpResult> {
  const marginPct = opts.marginPct ?? 15;
  const server = new rpc.Server(net.rpcUrl);
  const pub = pubOf(source);
  const build = async (a: xdr.SorobanAuthorizationEntry[], data?: xdr.SorobanTransactionData) => {
    const b = new TransactionBuilder(await server.getAccount(pub), { fee: BASE_FEE, networkPassphrase: net.networkPassphrase })
      .setTimeout(120)
      .addOperation(Operation.invokeHostFunction({ func, auth: a }));
    if (data) b.setSorobanData(data);
    return b.build();
  };
  const draft = await build(auth ?? []);
  const sim = await whileBusy(() => server.simulateTransaction(draft));
  if (!rpc.Api.isSimulationSuccess(sim)) throw new Error(`simulation failed: ${(sim as { error?: string }).error?.slice(0, 300) ?? "unknown"}`);
  const resourceFee = (BigInt(sim.minResourceFee) * BigInt(100 + marginPct)) / 100n;
  if (opts.maxFeeStroops !== undefined && resourceFee > opts.maxFeeStroops) throw Object.assign(new Error("fee above the cap"), { code: "FEE_LIMIT_EXCEEDED", feeStroops: resourceFee });
  const inner = await build(auth ?? sim.result?.auth ?? [], new SorobanDataBuilder(sim.transactionData.build()).setResourceFee(1).build());
  const env = inner.toEnvelope() as unknown as { value: { tx: { ext: { value: { resourceFee: unknown } } } } };
  env.value.tx.ext.value.resourceFee = xdr.Int64.fromString(resourceFee.toString());
  const innerSigned = TransactionBuilder.fromXDR(await signed(source, new Transaction(env as unknown as xdr.TransactionEnvelope, net.networkPassphrase), net.networkPassphrase), net.networkPassphrase) as Transaction;
  const bump = TransactionBuilder.buildFeeBumpTransaction(pub, BASE_FEE, innerSigned, net.networkPassphrase);
  const sent = await server.sendTransaction(TransactionBuilder.fromXDR(await signed(source, bump, net.networkPassphrase), net.networkPassphrase));
  if (sent.status === "ERROR") throw new Error(`send failed: ${JSON.stringify(sent.errorResult ?? {}).slice(0, 300)}`);
  for (let i = 0; i < 45; i++) {
    const r = await server.getTransaction(sent.hash);
    if (r.status === "SUCCESS") return { hash: sent.hash, returnValue: r.returnValue ?? null };
    if (r.status === "FAILED") throw new Error(`transaction failed on-chain: ${sent.hash}`);
    await new Promise((res) => setTimeout(res, 2000));
  }
  throw new Error(`not confirmed: ${sent.hash}`);
}

/** `fn(args)` on `contractId`, sent as a fee-bump paid by `source`. Returns the hash. */
export async function invokeWithFeeBump(net: NfaNetwork, source: FeeBumpSource, contractId: string, fn: string, args: xdr.ScVal[]): Promise<string> {
  const func = xdr.HostFunction.hostFunctionTypeInvokeContract(new xdr.InvokeContractArgs({ contractAddress: new Contract(contractId).address().toScAddress(), functionName: fn, args }));
  return (await sendHostFunctionWithFeeBump(net, source, func, null)).hash;
}

/** What a contract client's unsimulated call carries (stellar-sdk AssembledTransaction options). */
interface CallOptions { contractId: string; method: string; args?: xdr.ScVal[]; publicKey?: string; signTransaction?: SignTx; parseResultXdr?: (v: xdr.ScVal) => unknown }

let unsimulated = 0;
/** True while `sendWithFeeBumpFallback` rebuilds a call; the SDK's clients then skip simulation. */
export const buildingUnsimulated = () => unsimulated > 0;

/**
 * Sends a contract-client call (`build` returns e.g. `escrow.take_ad({...})`). If the SDK refuses
 * it because the fee won't fit uint32, the same call is rebuilt unsimulated to recover its
 * contract, method, arguments and signer, and sent as a fee-bump paid by the signer. The result
 * has the shape callers read from `signAndSend()`: `result`, and the hash in both response fields.
 */
export async function sendWithFeeBumpFallback<T>(net: NfaNetwork, build: () => Promise<{ signAndSend(): Promise<T> }>): Promise<T> {
  try {
    return await (await build()).signAndSend();
  } catch (e) {
    if (!isFeeOverflow(e)) throw e;
    let p: Promise<{ signAndSend(): Promise<T> }>;
    unsimulated++;
    try { p = build(); } finally { unsimulated--; }
    const o = ((await p) as unknown as { options: CallOptions }).options;
    if (!o.publicKey || !o.signTransaction) throw e;
    const func = xdr.HostFunction.hostFunctionTypeInvokeContract(new xdr.InvokeContractArgs({ contractAddress: new Contract(o.contractId).address().toScAddress(), functionName: o.method, args: o.args ?? [] }));
    const r = await sendHostFunctionWithFeeBump(net, { publicKey: o.publicKey, signTransaction: o.signTransaction }, func, null);
    return {
      result: r.returnValue && o.parseResultXdr ? o.parseResultXdr(r.returnValue) : undefined,
      sendTransactionResponse: { hash: r.hash, status: "PENDING" },
      getTransactionResponse: { txHash: r.hash, status: "SUCCESS" },
    } as unknown as T;
  }
}
