/**
 * Opens an nfa-attest order for a REAL bank transfer to the merchant whose Teller config is in
 * apps/teller/.env (gitignored): the bank, the salted alert-address hash and the account's last
 * 4 digits come from there and are never printed. The contract adds a unique ₦1–999 to the base,
 * and this prints the exact amount to send. Teller (BANK=GTBANK) then proves the bank's alert.
 *
 *   pnpm --filter @nofakealert/scripts real-order [--base <naira, default 100>] [--hours <default 2>] [--dry]
 *
 * The opening platform is a test identity (nfa-demo-platform), not a real company. The order's
 * public terms (bank, amount, last 4, the salted hash) are on-chain by design.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { commitments, initHasher } from "@nofakealert/prover";

const root = join(import.meta.dirname, "..");
const dep = JSON.parse(readFileSync(join(root, "deployments/testnet.json"), "utf8")) as { attest: string };
const env = Object.fromEntries(
  readFileSync(join(root, "apps/teller/.env"), "utf8").split("\n").filter((l) => /^[A-Z_0-9]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
) as Record<string, string>;
for (const k of ["ALERT_ADDRESS", "TO_SALT", "ACCOUNT_LAST4", "BANK"]) if (!env[k]) throw new Error(`apps/teller/.env has no ${k}`);

const arg = (name: string, d: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1]! : d; };
const baseNaira = BigInt(arg("base", "100"));
const hours = Number(arg("hours", "2"));
const dry = process.argv.includes("--dry");

const PLATFORM = "nfa-demo-platform";
let platform: string;
try { platform = execFileSync("stellar", ["keys", "address", PLATFORM], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim(); }
catch {
  execFileSync("stellar", ["keys", "generate", PLATFORM, "--network", "testnet", "--fund"], { stdio: "ignore" });
  platform = execFileSync("stellar", ["keys", "address", PLATFORM], { encoding: "utf8" }).trim();
}

await initHasher();
const orderId = randomBytes(32).toString("hex");
const terms = JSON.stringify({
  bank_id: env.BANK,
  recipient_email_hash: commitments.toAddress(env.ALERT_ADDRESS!, BigInt(env.TO_SALT!)).toString(16).padStart(64, "0"),
  recipient_last4: Number(env.ACCOUNT_LAST4),
  amount_kobo: Number(baseNaira * 100n),
  add_offset: true,
  expires_in: Math.round(hours * 3600),
});
const r = spawnSync("stellar", ["contract", "invoke", "--network", "testnet", "--source", PLATFORM, "--id", dep.attest, ...(dry ? ["--send=no"] : []), "--",
  "open_order", "--platform", platform, "--order_id", orderId, "--terms", terms], { encoding: "utf8" });
if (r.status !== 0) throw new Error(`open_order failed:\n${r.stderr.slice(-1500)}`);
const tx = /tx\/([0-9a-f]{64})/.exec(r.stderr)?.[1];
const out = JSON.parse(r.stdout.trim()) as { amount_kobo?: string | number; reference?: unknown } | string | number;
const amountKobo = typeof out === "object" && out && "amount_kobo" in out ? BigInt(out.amount_kobo!) : null;
const summary = { bank: env.BANK, platform, order_id: orderId, naira_to_send: amountKobo === null ? r.stdout.trim() : `₦${(amountKobo / 100n).toLocaleString("en-NG")}`, expires_in_hours: hours, tx: tx ?? (dry ? "(dry run)" : null) };
console.log(JSON.stringify(summary, null, 2));
if (!dry) appendFileSync(join(homedir(), "nfa-private", "real-orders.jsonl"), JSON.stringify({ ...summary, at: new Date().toISOString() }) + "\n", { mode: 0o600 });
