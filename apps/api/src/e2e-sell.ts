/**
 * Live sell-direction test on Stellar testnet, against a running API (local or hosted):
 *
 *   a fresh seller (G-address) gets test USDC from the faucet
 *   -> takes the desk's sell ad, naming their own TestBank account (salted inbox hash, last 4)
 *   -> the desk pays: TestBank debit alert, native debit proof, claim_paid  (state PaidClaimed)
 *   -> deal A: the seller proves their own credit alert with their salt -> release_with_proof
 *   -> deal B: the seller flags "not received" (bond from their wallet) -> the desk matches it
 *
 *   API_URL=http://localhost:8791 pnpm --filter @nofakealert/api e2e:sell
 *
 * Testnet only. The seller key is random and thrown away; it is never printed.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import type { CompiledCircuit, InputMap } from "@noir-lang/noir_js";
import { TESTBANK_CREDIT } from "@nofakealert/bank-templates";
import { buildCreditInputs, commitments, initHasher, modulusFromKey, proveNative } from "@nofakealert/prover";
import { clients, reader, TESTNET, type DealView } from "@nofakealert/sdk";
import { sentHash } from "@nofakealert/teller";
import { hex32 } from "./desk";
import { userInbox } from "./sell";
import { stellarOps, UNIT } from "./stellar";

const API = (process.env.API_URL ?? "http://localhost:8791").replace(/\/$/, "");
const root = join(import.meta.dirname, "../../..");
const net = TESTNET;
const read = reader(net);
const ops = stellarOps(net);
const t0 = Date.now();
const log = (msg: string, extra: Record<string, unknown> = {}) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${msg}`, Object.keys(extra).length ? JSON.stringify(extra) : "");

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(`${API}${path}`, { ...init, headers: { "content-type": "application/json" } });
  const body = (await r.json()) as T & { error?: string };
  if (!r.ok) throw new Error(`${path}: ${body.error ?? r.status}`);
  return body;
}

async function until<T>(what: string, fn: () => Promise<T | null | undefined | false>, timeoutMs = 300_000): Promise<T> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = await fn().catch(() => null);
    if (v) return v;
    await new Promise((r) => setTimeout(r, 3_000));
  }
  throw new Error(`timed out waiting for ${what}`);
}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`assertion failed: ${msg}`);
}

await initHasher();
const seller = Keypair.random();
const sellerAddr = seller.publicKey();
const escrow = clients(net, { publicKey: sellerAddr, ...basicNodeSigner(seller, net.networkPassphrase) }).escrow;
const toSalt = BigInt("0x" + Buffer.from(Keypair.random().rawPublicKey()).toString("hex").slice(0, 32));
const last4 = 4000 + Math.floor(Math.random() * 5000);

await ops.ensureFunded(sellerAddr);
await ops.ensureUsdcTrustline(seller);
const faucet = await api<{ tx: string; usdc: number }>("/faucet", { method: "POST", body: JSON.stringify({ address: sellerAddr }) });
log("seller funded", { usdc: faucet.usdc, tx: faucet.tx });
const sell = await until("the sell desk", async () => { const s = await api<{ ready: boolean; adId: number | null }>("/sell"); return s.ready && s.adId !== null ? s : null; });
log("sell ad", { ad: sell.adId });

async function openSellDeal(amount: bigint): Promise<DealView> {
  const before = await ops.usdcBalance(sellerAddr);
  const tx = await escrow.take_ad({
    ad_id: sell.adId!,
    taker: sellerAddr,
    amount,
    recipient: { bank_id: "TESTBANK", email_hash: hex32(commitments.toAddress(userInbox(sellerAddr), toSalt)), last4, name_hash: Buffer.alloc(32) },
  });
  const sent = await tx.signAndSend();
  const deal = await until("the new deal", async () => (await read.recentDeals(10)).find((d) => d.locker === sellerAddr && d.state <= 1 && d.amount === amount));
  const after = await ops.usdcBalance(sellerAddr);
  assert(before - after === amount, `seller's wallet should drop by the locked amount (${before} -> ${after})`);
  assert(deal.side === 1 && deal.payer !== sellerAddr && deal.recipient.last4 === last4, "sell deal binds the seller's own account (T34)");
  log("sell deal opened: USDC locked from the seller's wallet", { deal: deal.id.toString(), naira: Number(deal.naira_kobo) / 100, tx: sentHash(sent) });
  await api(`/sell/${deal.id}/nudge`, { method: "POST" });
  return deal;
}

async function waitPaid(deal: DealView) {
  const d = await until("claim_paid by the desk", async () => { const x = await read.deal(deal.id); return x.state === 1 ? x : null; });
  // The chain can show PaidClaimed a moment before the desk's own record of it.
  const job = await until("the desk's payment record", async () => {
    const j = await api<{ outcome: string; steps: Array<{ text: string; tx?: string }>; creditEml: string | null }>(`/sell/${deal.id}`);
    return j.outcome === "paid" ? j : null;
  }, 30_000);
  assert(job.creditEml, "the seller's inbox got a credit alert");
  log("desk proved its debit on-chain: PaidClaimed", { deal: deal.id.toString(), tx: job.steps.find((s) => s.tx)?.tx });
  return { d, creditEml: job.creditEml };
}

// Deal A: the seller's own credit alert releases the USDC to the desk.
const A = await openSellDeal(3n * UNIT);
const paidA = await waitPaid(A);
const circuit = JSON.parse(readFileSync(join(root, "circuits/target/testbank_credit.json"), "utf8")) as CompiledCircuit;
const modulus = modulusFromKey(readFileSync(join(root, "fixtures/testbank/keys/nfa2026.public.pem"), "utf8"));
const { inputs } = buildCreditInputs(paidA.creditEml, TESTBANK_CREDIT, modulus, { to: toSalt, name: 0n });
const proof = await proveNative(circuit, inputs as unknown as InputMap);
const public_inputs: Buffer[] = [];
for (let i = 0; i < proof.publicInputs.length; i += 32) public_inputs.push(Buffer.from(proof.publicInputs.subarray(i, i + 32)));
const rel = await escrow.release_with_proof({ deal_id: A.id, circuit_id: net.circuits.testbankCredit, proof: Buffer.from(proof.proof), public_inputs });
const relSent = await rel.signAndSend();
const doneA = await read.deal(A.id);
assert(doneA.state === 3, "deal A released");
log("deal A: the seller proved their own credit alert; USDC released to the desk", { tx: sentHash(relSent) });

// Deal B: the seller says the naira never came. Bond from their wallet; the desk matches it.
const B = await openSellDeal(2n * UNIT);
await waitPaid(B);
const flag = await escrow.flag_not_received({ deal_id: B.id, caller: sellerAddr });
const flagSent = await flag.signAndSend();
log("deal B: seller flagged not received (bonded)", { tx: sentHash(flagSent) });
const disputed = await until("the desk to match the bond", async () => { const x = await read.deal(B.id); return x.state === 2 && x.payer_bond > 0n ? x : null; });
assert(disputed.payer_bond === disputed.locker_bond, "bonds are equal");
log("deal B: the desk matched the bond; an arbiter rules next", { bond: Number(disputed.payer_bond) / 1e7 });

console.log(`\nSELL E2E PASSED in ${((Date.now() - t0) / 1000).toFixed(0)}s: deals ${A.id} (released by the seller's proof) and ${B.id} (disputed, bonds matched)`);
