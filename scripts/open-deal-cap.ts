/**
 * Live check of T55 on testnet: the fee relayer opens a buyer's first 3 unpaid deals and refuses
 * the 4th. Uses a throwaway buyer that holds no funds; the unpaid deals expire by themselves.
 *
 *   pnpm --filter @nofakealert/scripts open-deal-cap <ad id>
 */
import { Account, Address, Contract, Keypair, Operation, TransactionBuilder, authorizeEntry, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import { TESTNET } from "@nofakealert/sdk";

const API = process.env.NFA_API_URL ?? "https://api-production-01a06e64.up.railway.app";
const ad = process.argv[2];
if (!/^\d+$/.test(ad ?? "")) throw new Error("usage: open-deal-cap <ad id>");
const buyer = Keypair.random();
const server = new rpc.Server(TESTNET.rpcUrl);
await fetch(`https://friendbot.stellar.org?addr=${buyer.publicKey()}`);

async function takeAd() {
  const func = xdr.HostFunction.hostFunctionTypeInvokeContract(new xdr.InvokeContractArgs({
    contractAddress: new Contract(TESTNET.contracts.escrow).address().toScAddress(),
    functionName: "take_ad",
    args: [nativeToScVal(Number(ad), { type: "u32" }), new Address(buyer.publicKey()).toScVal(), nativeToScVal(10_000_000n, { type: "i128" }), xdr.ScVal.scvVoid()],
  }));
  // Simulated from another source, so the buyer's approval comes back as a separate entry to sign.
  const draft = new TransactionBuilder(new Account(Keypair.random().publicKey(), "0"), { fee: "100", networkPassphrase: TESTNET.networkPassphrase })
    .addOperation(Operation.invokeHostFunction({ func, auth: [] })).setTimeout(60).build();
  const sim = await server.simulateTransaction(draft);
  if (!rpc.Api.isSimulationSuccess(sim)) throw new Error(`simulation failed: ${sim.error.slice(0, 200)}`);
  const until = sim.latestLedger + 60;
  const auth = await Promise.all((sim.result?.auth ?? []).map((e) => authorizeEntry(e, buyer, until, TESTNET.networkPassphrase)));
  const r = await fetch(`${API}/relayer`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ func: func.toXDR("base64"), auth: auth.map((a) => a.toXDR("base64")) }),
  });
  return { status: r.status, body: (await r.json()) as { error?: string; message?: string; data?: { hash: string } } };
}

for (let i = 1; i <= 3; i++) {
  const r = await takeAd();
  if (r.status !== 200) throw new Error(`deal ${i} should open: ${r.status} ${r.body.message}`);
  console.log(`deal ${i} opened: ${r.body.data!.hash}`);
}
const fourth = await takeAd();
if (fourth.status !== 429 || fourth.body.error !== "OPEN_DEAL_LIMIT") throw new Error(`the 4th deal should be refused: ${fourth.status} ${JSON.stringify(fourth.body)}`);
console.log(`4th refused: ${fourth.body.message}`);
