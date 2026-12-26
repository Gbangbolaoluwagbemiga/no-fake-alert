/**
 * Run C, the payer's side of a real cross-bank deal (D-042): the payer proves their Opay debit
 * alert ("I've paid") on a deal opened by `real-deal` on a GTBank ad, and claim_paid starts the
 * default timer. The proof is made on this machine; the email never leaves it. Only the
 * transaction hash is printed (the amount and account digits stay in ~/nfa-private).
 *
 *   pnpm --filter @nofakealert/scripts real-claim --deal <id> --eml ~/nfa-private/opay/<alert>.eml
 *
 * The payer is the deal's taker, `nfa-gtb-buyer` (a test account, not a person); claim_paid
 * itself needs no signature, so any account can submit it. The name salt comes from
 * apps/teller/.env (gitignored): the merchant shares it with payers with the bank details.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { CompiledCircuit, InputMap } from "@noir-lang/noir_js";
import { buildOpayDebitInputs, initHasher, modulusFromKey, proveNative } from "@nofakealert/prover";

const root = join(import.meta.dirname, "..");
const dep = JSON.parse(readFileSync(join(root, "deployments/testnet.json"), "utf8")) as { escrow: string };
const env = Object.fromEntries(
  readFileSync(join(root, "apps/teller/.env"), "utf8").split("\n").filter((l) => /^[A-Z_0-9]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
) as Record<string, string>;
const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const dealId = arg("deal");
const emlPath = arg("eml");
if (!dealId || !emlPath || !env.NAME_SALT || !env.ACCOUNT_LAST4) {
  console.error("usage: real-claim --deal <id> --eml <opay debit alert> (apps/teller/.env needs NAME_SALT and ACCOUNT_LAST4)");
  process.exit(2);
}
function cli(args: string[]): { out: string; tx?: string } {
  const r = spawnSync("stellar", args, { encoding: "utf8", maxBuffer: 1 << 24 });
  if (r.status !== 0) throw new Error(`stellar ${args.slice(0, 3).join(" ")} … failed:\n${r.stderr.slice(-1500)}`);
  return { out: r.stdout.trim(), tx: /tx\/([0-9a-f]{64})/.exec(r.stderr)?.[1] };
}
const escrow = (fn: string, args: string[], send = true) =>
  cli(["contract", "invoke", "--network", "testnet", "--source", "nfa-gtb-buyer", "--id", dep.escrow, ...(send ? [] : ["--send=no"]), "--", fn, ...args]);

await initHasher();
const deal = JSON.parse(escrow("get_deal", ["--deal_id", dealId], false).out) as { naira_kobo: string | number; state: number };
// The CLI prints the contract's DealState as its number (nfa-escrow types.rs).
const STATES = ["Funded", "PaidClaimed", "Disputed", "Released", "Refunded", "Resolved"];
const stateName = (n: number) => STATES[n] ?? `unknown (${n})`;
if (stateName(deal.state) !== "Funded") throw new Error(`deal ${dealId} is ${stateName(deal.state)}; a claim needs Funded`);

const opayKey = readFileSync(join(root, "fixtures/banks/opay-nigeria.com-nc2048.public.pem"), "utf8");
const { inputs, facts } = buildOpayDebitInputs(readFileSync(resolve(emlPath), "utf8"), modulusFromKey(opayKey), { to: 1n, name: BigInt(env.NAME_SALT) });
// Checked here so a wrong alert fails with a reason instead of an on-chain refusal.
if (facts.amountKobo !== BigInt(deal.naira_kobo)) throw new Error("this alert's amount isn't the deal's exact amount");
if (facts.recipientLast4 !== env.ACCOUNT_LAST4) throw new Error("this alert paid a different account");

const circuit = JSON.parse(readFileSync(join(root, "circuits/target/opay_debit.json"), "utf8")) as CompiledCircuit;
const t0 = performance.now();
const p = await proveNative(circuit, inputs as unknown as InputMap);
const proveSecs = ((performance.now() - t0) / 1000).toFixed(1);
const pis = Array.from({ length: p.publicInputs.length / 32 }, (_, i) => Buffer.from(p.publicInputs.subarray(i * 32, i * 32 + 32)).toString("hex"));
const claim = escrow("claim_paid", [
  "--deal_id", dealId, "--circuit_id", "opay_db",
  "--proof", Buffer.from(p.proof).toString("hex"), "--public_inputs", JSON.stringify(pis),
]);
const after = JSON.parse(escrow("get_deal", ["--deal_id", dealId], false).out) as { state: number };
const summary = { run: "C (cross-bank claim)", payer_bank: "OPAY", deal_id: dealId, prove_secs: Number(proveSecs), claim_paid_tx: claim.tx, state: stateName(after.state) };
console.log(JSON.stringify(summary, null, 2));
appendFileSync(join(homedir(), "nfa-private", "real-orders.jsonl"), JSON.stringify({ ...summary, at: new Date().toISOString() }) + "\n", { mode: 0o600 });
