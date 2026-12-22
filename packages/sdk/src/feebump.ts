import { BASE_FEE, Contract, Keypair, Operation, SorobanDataBuilder, Transaction, TransactionBuilder, rpc, xdr } from "@stellar/stellar-sdk";
import type { NfaNetwork } from "./network";

/**
 * A transaction's own fee field is a uint32 (at most ~429 XLM). When the network's write prices
 * are high (testnet's were in December 2026: one new persistent entry cost hundreds of XLM), a
 * contract call that writes state can need more than that, and the SDK refuses to build it.
 *
 * Soroban's resource fee is an int64 inside the transaction's Soroban data, and a fee-bump
 * envelope's outer fee is an int64 too. So the inner transaction states the real resource fee
 * and the same key wraps it in a fee bump that pays for it. Nothing about authorization changes:
 * the contract sees the same call from the same source.
 */
export const UINT32_FEE_ROOM = 4_000_000_000n;

/** True for the SDK's "Total fee ... exceeds the maximum uint32 value" refusal. */
export const isFeeOverflow = (e: unknown) => /exceeds the maximum uint32/i.test(String((e as Error)?.message ?? e));

/**
 * Simulates `fn(args)` on `contractId` from `source`, then sends it as a fee-bump transaction
 * paid by `source`. Returns the hash once the transaction succeeds; throws if it fails on-chain.
 * Only for calls whose authorization is the source account itself (or none).
 */
export async function invokeWithFeeBump(net: NfaNetwork, source: Keypair, contractId: string, fn: string, args: xdr.ScVal[], marginPct = 15): Promise<string> {
  const server = new rpc.Server(net.rpcUrl);
  const build = async (auth: xdr.SorobanAuthorizationEntry[] | null, data?: xdr.SorobanTransactionData) => {
    const b = new TransactionBuilder(await server.getAccount(source.publicKey()), { fee: BASE_FEE, networkPassphrase: net.networkPassphrase }).setTimeout(120);
    if (auth) {
      b.addOperation(Operation.invokeHostFunction({
        func: xdr.HostFunction.hostFunctionTypeInvokeContract(new xdr.InvokeContractArgs({ contractAddress: new Contract(contractId).address().toScAddress(), functionName: fn, args })),
        auth,
      }));
    } else b.addOperation(new Contract(contractId).call(fn, ...args));
    if (data) b.setSorobanData(data);
    return b.build();
  };
  const sim = await server.simulateTransaction(await build(null));
  if (!rpc.Api.isSimulationSuccess(sim)) throw new Error(`simulation failed: ${(sim as { error?: string }).error?.slice(0, 300) ?? "unknown"}`);
  const resourceFee = (BigInt(sim.minResourceFee) * BigInt(100 + marginPct)) / 100n;
  const inner = await build(sim.result?.auth ?? [], new SorobanDataBuilder(sim.transactionData.build()).setResourceFee(1).build());
  const env = inner.toEnvelope() as unknown as { value: { tx: { ext: { value: { resourceFee: unknown } } } } };
  env.value.tx.ext.value.resourceFee = xdr.Int64.fromString(resourceFee.toString());
  const tx = new Transaction(env as unknown as xdr.TransactionEnvelope, net.networkPassphrase);
  tx.sign(source);
  const bump = TransactionBuilder.buildFeeBumpTransaction(source, BASE_FEE, tx, net.networkPassphrase);
  bump.sign(source);
  const sent = await server.sendTransaction(bump);
  if (sent.status === "ERROR") throw new Error(`send failed: ${JSON.stringify(sent.errorResult ?? {}).slice(0, 300)}`);
  for (let i = 0; i < 45; i++) {
    const r = await server.getTransaction(sent.hash);
    if (r.status === "SUCCESS") return sent.hash;
    if (r.status === "FAILED") throw new Error(`transaction failed on-chain: ${sent.hash}`);
    await new Promise((res) => setTimeout(res, 2000));
  }
  throw new Error(`not confirmed: ${sent.hash}`);
}
