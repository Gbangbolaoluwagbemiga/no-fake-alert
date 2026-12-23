/**
 * Sets up the "cloud desk": a second TestBank merchant whose Teller runs as its own always-on
 * service, deployed from apps/teller/Dockerfile exactly as a real merchant would (D-038, D-040).
 * Unlike the demo desk, its Teller key is not in the API: the API only delivers TestBank alerts
 * to the Teller's HTTP inbox.
 *
 *   pnpm --filter @nofakealert/scripts cloud-desk
 *
 * Creates (once) a testnet identity `nfa-cloud-merchant`, a scoped Teller key, a buy-USDC
 * TestBank ad with that key as `teller_signer`, and its liquidity and bond reserve. The Teller key,
 * salts and inbox token are written to ~/nfa-private/cloud-teller.json (mode 600) and never printed.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { commitments, initHasher } from "@nofakealert/prover";

/** Public facts about the cloud desk's fictional TestBank account (mirrored in apps/api/src/desk.ts). */
const CLOUD = { name: "NFA CLOUD DESK", alertAddress: "cloud@merchant.testbank.nfa", last4: 7788 };

const root = join(import.meta.dirname, "..");
const dep = JSON.parse(readFileSync(join(root, "deployments/testnet.json"), "utf8")) as { escrow: string; usdc: string };
const USDC_ASSET = "USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const NET = ["--network", "testnet"];
const UNIT = 10_000_000n;
const ALIAS = "nfa-cloud-merchant";
const file = join(homedir(), "nfa-private", "cloud-teller.json");

function cli(args: string[]): { out: string; tx?: string } {
  const r = spawnSync("stellar", args, { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`stellar ${args.slice(0, 3).join(" ")} … failed:\n${r.stderr.slice(-1500)}`);
  return { out: r.stdout.trim(), tx: /tx\/([0-9a-f]{64})/.exec(r.stderr)?.[1] };
}
const call = (fn: string, args: string[], send = true) =>
  cli(["contract", "invoke", ...NET, "--source", ALIAS, "--id", dep.escrow, ...(send ? [] : ["--send=no"]), "--", fn, ...args]);
const usdc = (addr: string) => BigInt(JSON.parse(cli(["contract", "invoke", ...NET, "--source", ALIAS, "--id", dep.usdc, "--send=no", "--", "balance", "--id", addr]).out));
const log = (k: string, v: unknown) => console.log(k.padEnd(22), typeof v === "string" ? v : JSON.stringify(v));

interface Private { tellerSecret: string; toSalt: string; nameSalt: string; inboxToken: string; adId?: string }
const field = () => "0x" + randomBytes(31).toString("hex"); // < the BN254 field modulus
const priv: Private = existsSync(file)
  ? (JSON.parse(readFileSync(file, "utf8")) as Private)
  : { tellerSecret: Keypair.random().secret(), toSalt: field(), nameSalt: field(), inboxToken: randomBytes(24).toString("hex") };
const save = () => writeFileSync(file, JSON.stringify(priv, null, 2) + "\n", { mode: 0o600 });
save();

await initHasher();
let merchant: string;
try { merchant = cli(["keys", "address", ALIAS]).out; } catch { cli(["keys", "generate", ALIAS, ...NET, "--fund"]); merchant = cli(["keys", "address", ALIAS]).out; }
const teller = Keypair.fromSecret(priv.tellerSecret).publicKey();
log("merchant", merchant);
log("teller_signer", teller);

// The Teller key pays its own heartbeat fees, so it needs a funded account.
const fb = await fetch(`https://friendbot.stellar.org/?addr=${teller}`);
log("teller funded", fb.ok ? "yes" : "already (or friendbot busy)");

if (!priv.adId) {
  cli(["tx", "new", "change-trust", ...NET, "--source", ALIAS, "--line", USDC_ASSET]);
  if (usdc(merchant) < 6n * UNIT) {
    cli(["tx", "new", "path-payment-strict-send", ...NET, "--source", ALIAS, "--send-asset", "native",
      "--send-amount", String(300n * UNIT), "--destination", merchant, "--dest-asset", USDC_ASSET, "--dest-min", String(6n * UNIT)]);
  }
  log("merchant USDC", Number(usdc(merchant)) / 1e7);
  const recipient = {
    bank_id: "TESTBANK",
    email_hash: commitments.toAddress(CLOUD.alertAddress, BigInt(priv.toSalt)).toString(16).padStart(64, "0"),
    last4: CLOUD.last4,
    name_hash: commitments.name(CLOUD.name, BigInt(priv.nameSalt)).toString(16).padStart(64, "0"),
  };
  const ad = call("create_ad", [
    "--merchant", merchant, "--side", "0", "--asset", dep.usdc, "--rate_kobo", "160000",
    "--min_amount", String(UNIT / 10n), "--max_amount", String(UNIT),
    "--recipient", JSON.stringify(recipient), "--teller_signer", JSON.stringify(teller),
  ]);
  priv.adId = ad.out.replace(/"/g, "");
  save();
  log("create_ad tx", ad.tx ?? "?");
  log("deposit_liquidity tx", call("deposit_liquidity", ["--ad_id", priv.adId, "--amount", String(5n * UNIT)]).tx ?? "?");
  log("deposit_bond_reserve", call("deposit_bond_reserve", ["--ad_id", priv.adId, "--amount", String(UNIT)]).tx ?? "?");
}
log("ad", priv.adId);
log("private config", "~/nfa-private/cloud-teller.json (not printed)");
