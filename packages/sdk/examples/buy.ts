/**
 * Buy USDC from the hosted demo desk with nothing but the SDK, on testnet:
 *   pnpm --filter @nofakealert/sdk example:buy
 * A throwaway buyer is created with friendbot. TestBank "pays" the desk, the desk's Teller
 * proves the alert, and watchDeal reports the release.
 */
import { Asset, BASE_FEE, Horizon, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import { formatAsset, formatNaira, openDeal, stateName, TESTNET, watchDeal } from "../src";

const API = process.env.NFA_API ?? "https://api-production-01a06e64.up.railway.app";
const buyer = Keypair.random();
await fetch(`https://friendbot.stellar.org/?addr=${buyer.publicKey()}`);
const horizon = new Horizon.Server(TESTNET.horizonUrl);
const usdc = new Asset("USDC", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");
const acct = await horizon.loadAccount(buyer.publicKey());
const trust = new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: TESTNET.networkPassphrase }).addOperation(Operation.changeTrust({ asset: usdc })).setTimeout(60).build();
trust.sign(buyer);
await horizon.submitTransaction(trust);

const desk = (await (await fetch(`${API}/desk`)).json()) as { adId: number };
const signer = { publicKey: buyer.publicKey(), ...basicNodeSigner(buyer, TESTNET.networkPassphrase) };
const { deal, tx } = await openDeal({ signer }, { adId: desk.adId, amount: 2n * 10_000_000n });
console.log(`deal ${deal.id}: pay ${formatNaira(deal.naira_kobo)} for ${formatAsset(deal.amount)} USDC (tx ${tx})`);

// Pay from a TestBank account: open one, take test naira from the faucet, then transfer.
const post = async <T>(path: string, body: object) => {
  const r = await fetch(`${API}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = (await r.json()) as T & { error?: string };
  if (!r.ok) throw new Error(j.error ?? `${path}: HTTP ${r.status}`);
  return j;
};
const { token } = await post<{ token: string }>("/testbank/accounts", {});
await post("/testbank/accounts/faucet", { token });
const paid = await post<{ balanceKobo: string }>("/testbank/pay", { dealId: deal.id.toString(), token });
console.log(`  sent from TestBank; balance now ${formatNaira(BigInt(paid.balanceKobo))}`);
const t0 = Date.now();
await new Promise<void>((done, fail) => {
  const timeout = setTimeout(() => { stop(); fail(new Error("not released within 3 minutes")); }, 180_000);
  const stop = watchDeal(deal.id, (d) => {
    console.log(`  ${((Date.now() - t0) / 1000).toFixed(1)}s  ${stateName(d.state)}`);
    if (d.state === 3) { clearTimeout(timeout); done(); }
  });
});
console.log("released: the desk's bank alert was proven on Stellar");
