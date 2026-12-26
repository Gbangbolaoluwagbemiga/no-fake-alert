/**
 * Run B: a USDC escrow deal settled by a REAL bank transfer. The merchant whose Teller config is in
 * apps/teller/.env (gitignored) gets a buy-USDC ad for its bank, with that Teller's key as the ad's
 * `teller_signer`; a test buyer takes it; this prints the exact naira amount to send. Teller
 * (AD_IDS=<ad>) then proves the bank's credit alert and calls release_with_proof, and the USDC
 * goes to the buyer. The alert address, salt and account digits come from .env and are never printed.
 *
 *   pnpm --filter @nofakealert/scripts real-deal [--ad <existing ad id>] [--usdc <deal size, default 0.1>] [--dry] [--ad-only]
 *     [--name-from <a payer bank's debit alert to this account>]
 *
 * `--name-from` sets the ad's salted name commitment to the account name exactly as a payer's
 * bank prints it (read from an Opay debit alert to this account, locally, never printed). A
 * payer at another bank can then claim "I've paid" with their debit alert: cross-bank debit
 * proofs must match both the account's last 4 digits and this name (D-042).
 *
 * `--ad-only` stops once the ad exists and is funded, without opening a deal (after an escrow redeploy).
 *
 * Identities (testnet, by alias only): nfa-gtb-merchant (the ad), nfa-gtb-buyer (the taker; a test
 * account, not a person). Both are funded by friendbot; the merchant buys testnet USDC on the DEX.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { commitments, decodeReference, initHasher, parseMessage, relaxedBody } from "@nofakealert/prover";
import { parseOpayDebitBody } from "@nofakealert/bank-templates";

const root = join(import.meta.dirname, "..");
const dep = JSON.parse(readFileSync(join(root, "deployments/testnet.json"), "utf8")) as { escrow: string; usdc: string };
const env = Object.fromEntries(
  readFileSync(join(root, "apps/teller/.env"), "utf8").split("\n").filter((l) => /^[A-Z_0-9]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
) as Record<string, string>;
for (const k of ["ALERT_ADDRESS", "TO_SALT", "NAME_SALT", "ACCOUNT_LAST4", "BANK", "TELLER_SECRET"]) if (!env[k]) throw new Error(`apps/teller/.env has no ${k}`);

const USDC_ASSET = "USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const NET = ["--network", "testnet"];
const UNIT = 10_000_000n;
const RATE_KOBO = 160_000n; // ₦1,600 per USDC, display rate for a test ad
const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const dry = process.argv.includes("--dry");
const dealUnits = BigInt(Math.round(Number(arg("usdc") ?? "0.1") * 1e7));

function cli(args: string[]): { out: string; tx?: string } {
  const r = spawnSync("stellar", args, { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`stellar ${args.slice(0, 3).join(" ")} … failed:\n${r.stderr.slice(-1500)}`);
  return { out: r.stdout.trim(), tx: /tx\/([0-9a-f]{64})/.exec(r.stderr)?.[1] };
}
const call = (source: string, fn: string, args: string[], send = true) =>
  cli(["contract", "invoke", ...NET, "--source", source, "--id", dep.escrow, ...(send ? [] : ["--send=no"]), "--", fn, ...args]);
function identity(name: string): string {
  try { return cli(["keys", "address", name]).out; } catch { cli(["keys", "generate", name, ...NET, "--fund"]); return cli(["keys", "address", name]).out; }
}
const usdc = (addr: string) => BigInt(JSON.parse(cli(["contract", "invoke", ...NET, "--source", "nfa-gtb-buyer", "--id", dep.usdc, "--send=no", "--", "balance", "--id", addr]).out));
const trust = (name: string) => cli(["tx", "new", "change-trust", ...NET, "--source", name, "--line", USDC_ASSET]);
const log = (k: string, v: unknown) => console.log(k.padEnd(22), typeof v === "string" ? v : JSON.stringify(v));

await initHasher();
const merchant = identity("nfa-gtb-merchant");
const buyer = identity("nfa-gtb-buyer");
const tellerPub = Keypair.fromSecret(env.TELLER_SECRET!).publicKey();
log("merchant", merchant);
log("buyer (test account)", buyer);
log("teller_signer", tellerPub);

const nameFrom = arg("name-from");
let recipientName: string | undefined;
if (nameFrom) {
  const f = parseOpayDebitBody(relaxedBody(parseMessage(readFileSync(nameFrom, "utf8")).body));
  if (!f) throw new Error("--name-from: not an Opay transfer alert");
  if (f.recipientAccount.slice(6) !== env.ACCOUNT_LAST4) throw new Error("--name-from: that alert paid a different account");
  recipientName = f.recipientName;
}

let adId = arg("ad");
const txs: Record<string, string | undefined> = {};
if (!adId) {
  trust("nfa-gtb-merchant");
  if (usdc(merchant) < 3n * UNIT) {
    cli(["tx", "new", "path-payment-strict-send", ...NET, "--source", "nfa-gtb-merchant", "--send-asset", "native",
      "--send-amount", String(100n * UNIT), "--destination", merchant, "--dest-asset", USDC_ASSET, "--dest-min", String(3n * UNIT)]);
  }
  log("merchant USDC", Number(usdc(merchant)) / 1e7);
  const recipient = {
    bank_id: env.BANK,
    email_hash: commitments.toAddress(env.ALERT_ADDRESS!, BigInt(env.TO_SALT!)).toString(16).padStart(64, "0"),
    last4: Number(env.ACCOUNT_LAST4),
    // Credits bind by the signed To: address; the name is for payers' debit alerts (D-042).
    name_hash: recipientName ? commitments.name(recipientName, BigInt(env.NAME_SALT!)).toString(16).padStart(64, "0") : "0".repeat(64),
  };
  log("name commitment", recipientName ? "set (cross-bank debit claims possible)" : "none (same-bank debit claims only)");
  const ad = call("nfa-gtb-merchant", "create_ad", [
    "--merchant", merchant, "--side", "0", "--asset", dep.usdc, "--rate_kobo", String(RATE_KOBO),
    "--min_amount", String(UNIT / 100n), "--max_amount", String(UNIT),
    "--recipient", JSON.stringify(recipient), "--teller_signer", JSON.stringify(tellerPub),
  ]);
  adId = ad.out.replace(/"/g, "");
  txs.create_ad = ad.tx;
  txs.deposit_liquidity = call("nfa-gtb-merchant", "deposit_liquidity", ["--ad_id", adId, "--amount", String(2n * UNIT)]).tx;
  txs.deposit_bond_reserve = call("nfa-gtb-merchant", "deposit_bond_reserve", ["--ad_id", adId, "--amount", String(UNIT)]).tx;
}
log("ad", adId);
if (process.argv.includes("--ad-only")) { log("txs", txs); process.exit(0); }

trust("nfa-gtb-buyer");
const take = call("nfa-gtb-buyer", "take_ad", ["--ad_id", adId, "--taker", buyer, "--amount", String(dealUnits)], !dry);
const dealId = take.out.replace(/"/g, "");
txs.take_ad = take.tx;
if (dry) { log("dry run: take_ad would return deal", dealId); process.exit(0); }
const deal = JSON.parse(call("nfa-gtb-buyer", "get_deal", ["--deal_id", dealId], false).out) as { naira_kobo: string | number; reference: string; pay_by: string | number };
const kobo = BigInt(deal.naira_kobo);
const summary = {
  run: "B (escrow)", bank: env.BANK, ad_id: adId, deal_id: dealId,
  usdc_to_buyer: Number(dealUnits) / 1e7,
  naira_to_send: `₦${(kobo / 100n).toLocaleString("en-NG")}.${String(kobo % 100n).padStart(2, "0")}`,
  reference: decodeReference(BigInt("0x" + deal.reference)) ?? null,
  pay_by: new Date(Number(deal.pay_by) * 1000).toISOString(),
  txs,
};
console.log(JSON.stringify(summary, null, 2));
appendFileSync(join(homedir(), "nfa-private", "real-orders.jsonl"), JSON.stringify({ ...summary, at: new Date().toISOString() }) + "\n", { mode: 0o600 });
