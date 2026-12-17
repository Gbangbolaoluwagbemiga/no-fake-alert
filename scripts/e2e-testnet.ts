/**
 * End-to-end TESTBANK flow on Stellar testnet, against the deployed contracts
 * (deployments/testnet.json):
 *
 *   merchant creates an ad with USDC liquidity and a Teller key
 *   -> buyer takes it (the contract picks the unique naira amount and the reference)
 *   -> TESTBANK emails the merchant a DKIM-signed credit alert for exactly that amount
 *   -> the alert is proven locally (the email never leaves this machine)
 *   -> the Teller key submits release_with_proof -> USDC lands with the buyer.
 *
 * Test actors are dedicated testnet identities (nfa-e2e-*), created and funded by friendbot
 * on first run, used by alias only. The merchant buys testnet USDC on the testnet DEX.
 *
 *   pnpm --filter @nofakealert/scripts e2e:testnet
 */
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CompiledCircuit, InputMap } from "@noir-lang/noir_js";
import { TESTBANK_CREDIT } from "@nofakealert/bank-templates";
import { buildCreditInputs, commitments, decodeReference, initHasher, modulusFromKey, proveNative } from "@nofakealert/prover";
import { loadOrCreateKey, signCreditAlert } from "@nofakealert/testbank";

const root = join(import.meta.dirname, "..");
const dep = JSON.parse(readFileSync(join(root, "deployments/testnet.json"), "utf8"));
const USDC_ASSET = "USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const NET = ["--network", "testnet"];
const UNIT = 10_000_000n;

function stellar(args: string[]): { out: string } {
  try {
    const r = execFileSync("stellar", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return { out: r.trim() };
  } catch (e) {
    const err = e as { stderr?: string; stdout?: string };
    throw new Error(`stellar ${args.slice(0, 6).join(" ")} failed:\n${(err.stderr ?? "").slice(-1500)}`);
  }
}

/** Sends a contract call and returns its result and transaction hash. */
/** A read-only contract call (simulated, not sent). */
function invoke(source: string, id: string, fn: string, args: string[], send = true): { out: string } {
  return stellar(["contract", "invoke", ...NET, "--source", source, "--id", id, ...(send ? [] : ["--send=no"]), "--", fn, ...args]);
}

function invokeTx(source: string, id: string, fn: string, args: string[]): { out: string; tx: string } {
  const full = ["contract", "invoke", ...NET, "--source", source, "--id", id, "--", fn, ...args];
  const res = spawn(full);
  const m = /tx\/([0-9a-f]{64})/.exec(res.stderr);
  if (res.status !== 0) throw new Error(`${fn} failed:\n${res.stderr.slice(-2000)}`);
  return { out: res.stdout.trim(), tx: m?.[1] ?? "(hash not printed)" };
}

function spawn(args: string[]) {
  const r = spawnSync("stellar", args, { encoding: "utf8" });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

function identity(name: string): string {
  try {
    return stellar(["keys", "address", name]).out;
  } catch {
    stellar(["keys", "generate", name, ...NET, "--fund"]);
    return stellar(["keys", "address", name]).out;
  }
}

function usdcBalance(addr: string): bigint {
  return BigInt(JSON.parse(invoke("nfa-e2e-buyer", dep.usdc, "balance", ["--id", addr], false).out));
}

function trustUsdc(name: string) {
  stellar(["tx", "new", "change-trust", ...NET, "--source", name, "--line", USDC_ASSET]);
}

const log = (...a: unknown[]) => console.log(...a);
const hex32 = (v: bigint) => v.toString(16).padStart(64, "0");

await initHasher();
const merchant = identity("nfa-e2e-merchant");
const buyer = identity("nfa-e2e-buyer");
const teller = identity("nfa-e2e-teller");
log({ merchant, buyer, teller });

// 0. The TESTBANK key must be live in the registry (proposed by deploy-testnet.sh, timelocked).
const keys = JSON.parse(invoke("nfa-e2e-buyer", dep.registry, "keys", ["--bank_id", "TESTBANK"], false).out) as unknown[];
if (keys.length === 0) {
  const p = dep.pending?.registry_testbank_proposal ?? 0;
  log(`executing TESTBANK key proposal ${p}:`, invokeTx("nfa-e2e-buyer", dep.registry, "execute_key", ["--proposal_id", String(p)]).tx);
}

// 1. Funds: merchant buys testnet USDC on the DEX; buyer needs a trustline to receive it.
for (const who of ["nfa-e2e-merchant", "nfa-e2e-buyer"]) trustUsdc(who);
if (usdcBalance(merchant) < 75n * UNIT) {
  stellar(["tx", "new", "path-payment-strict-send", ...NET, "--source", "nfa-e2e-merchant", "--send-asset", "native",
    "--send-amount", String(300n * UNIT), "--destination", merchant, "--dest-asset", USDC_ASSET, "--dest-min", String(75n * UNIT)]);
}
log("merchant USDC:", Number(usdcBalance(merchant)) / 1e7);

// 2. Merchant ad. The alert address is committed with a salt only the merchant (and its Teller) knows.
const alertAddress = "e2e.merchant@example.com";
const toSalt = BigInt("0x" + randomBytes(16).toString("hex"));
const nameSalt = BigInt("0x" + randomBytes(16).toString("hex"));
const recipient = {
  bank_id: "TESTBANK",
  email_hash: hex32(commitments.toAddress(alertAddress, toSalt)),
  last4: 3456,
  name_hash: hex32(commitments.name("TEST MERCHANT", nameSalt)),
};
const ad = invokeTx("nfa-e2e-merchant", dep.escrow, "create_ad", [
  "--merchant", merchant, "--side", "0", "--asset", dep.usdc, "--rate_kobo", "160000",
  "--min_amount", String(UNIT), "--max_amount", String(500n * UNIT),
  "--recipient", JSON.stringify(recipient), "--teller_signer", JSON.stringify(teller),
]);
const adId = ad.out;
log("create_ad", adId, ad.tx);
log("deposit_liquidity", invokeTx("nfa-e2e-merchant", dep.escrow, "deposit_liquidity", ["--ad_id", adId, "--amount", String(50n * UNIT)]).tx);
log("deposit_bond_reserve", invokeTx("nfa-e2e-merchant", dep.escrow, "deposit_bond_reserve", ["--ad_id", adId, "--amount", String(5n * UNIT)]).tx);
log("heartbeat", invokeTx("nfa-e2e-teller", dep.escrow, "heartbeat", ["--ad_id", adId]).tx);

// 3. Staking tiers: with a 5 USDC reserve the ad is Starter (cap 25), so a 31.25 USDC deal is refused
//    on-chain (AboveTierLimit = #38). Staking to 20 lifts it to Verified (cap 100).
const DEAL = (3125n * UNIT) / 100n;
log("tier before stake:", invoke("nfa-e2e-buyer", dep.escrow, "ad_tier", ["--ad_id", adId], false).out);
const refused = spawn(["contract", "invoke", ...NET, "--source", "nfa-e2e-buyer", "--id", dep.escrow, "--send=no", "--", "take_ad",
  "--ad_id", adId, "--taker", buyer, "--amount", String(DEAL)]);
if (refused.status === 0 || !refused.stderr.includes("#38")) throw new Error(`expected AboveTierLimit (#38), got:\n${refused.stderr.slice(-800)}`);
log("take_ad above the Starter cap: refused with #38 (AboveTierLimit)");
log("stake to Verified:", invokeTx("nfa-e2e-merchant", dep.escrow, "deposit_bond_reserve", ["--ad_id", adId, "--amount", String(15n * UNIT)]).tx);
log("tier after stake:", invoke("nfa-e2e-buyer", dep.escrow, "ad_tier", ["--ad_id", adId], false).out);

// 4. Buyer takes 31.25 USDC (= N50,000 at N1,600) plus the contract's unique offset.
const take = invokeTx("nfa-e2e-buyer", dep.escrow, "take_ad", ["--ad_id", adId, "--taker", buyer, "--amount", String((3125n * UNIT) / 100n)]);
const dealId = take.out;
const deal = JSON.parse(invoke("nfa-e2e-buyer", dep.escrow, "get_deal", ["--deal_id", dealId], false).out);
const nairaKobo = BigInt(deal.naira_kobo);
const reference = decodeReference(BigInt("0x" + deal.reference));
if (!reference) throw new Error("deal has no reference");
log("take_ad", { dealId, naira: Number(nairaKobo) / 100, reference, tx: take.tx });

// 5. The buyer "pays" and TESTBANK sends the merchant a signed alert for exactly that amount.
const alertAt = Date.now();
const eml = signCreditAlert({ to: alertAddress, amountKobo: nairaKobo, last4: "3456", senderName: "TEST BUYER", narration: reference }, loadOrCreateKey());
const work = mkdtempSync(join(tmpdir(), "nfa-e2e-"));
try {
  // 6. Prove locally.
  const circuit = JSON.parse(readFileSync(join(root, "circuits/target/testbank_credit.json"), "utf8")) as CompiledCircuit;
  const modulus = modulusFromKey(readFileSync(join(root, "fixtures/testbank/keys/nfa2026.public.pem"), "utf8"));
  const { inputs } = buildCreditInputs(eml, TESTBANK_CREDIT, modulus, { to: toSalt, name: nameSalt });
  const p = await proveNative(circuit, inputs as unknown as InputMap);
  const proofFile = join(work, "proof");
  const piFile = join(work, "public_inputs.json");
  writeFileSync(proofFile, p.proof);
  const pis: string[] = [];
  for (let i = 0; i < p.publicInputs.length; i += 32) pis.push(Buffer.from(p.publicInputs.subarray(i, i + 32)).toString("hex"));
  writeFileSync(piFile, JSON.stringify(pis));
  log("proved", { witnessMs: Math.round(p.witnessMs), proveMs: Math.round(p.proveMs) });

  // 7. Teller's key relays the proof (anyone could; it gives Teller no power over funds).
  const before = usdcBalance(buyer);
  const rel = spawn(["contract", "invoke", ...NET, "--source", "nfa-e2e-teller", "--id", dep.escrow, "--", "release_with_proof",
    "--deal_id", dealId, "--circuit_id", "tb_credit", "--proof-file-path", proofFile, "--public_inputs-file-path", piFile]);
  if (rel.status !== 0) throw new Error(`release_with_proof failed:\n${rel.stderr.slice(-2000)}`);
  const relTx = /tx\/([0-9a-f]{64})/.exec(rel.stderr)?.[1];
  const after = usdcBalance(buyer);
  const state = JSON.parse(invoke("nfa-e2e-buyer", dep.escrow, "get_deal", ["--deal_id", dealId], false).out).state;
  const result = {
    deal_id: Number(dealId),
    naira: Number(nairaKobo) / 100,
    reference,
    state,
    buyer_received_usdc: Number(after - before) / 1e7,
    alert_to_release_secs: Math.round((Date.now() - alertAt) / 1000),
    txs: { create_ad: ad.tx, take_ad: take.tx, release_with_proof: relTx },
  };
  log(JSON.stringify(result, null, 2));
  if (after - before !== (3125n * UNIT) / 100n) throw new Error("buyer did not receive the deal amount");
} finally {
  rmSync(work, { recursive: true, force: true });
}
