/**
 * End-to-end platform flow on Stellar testnet against nfa-attest (deployments/testnet.json):
 *
 *   platform A opens an order to a merchant (the contract picks the unique amount and reference)
 *   -> platform B tries to open the same amount to the same merchant: refused (AmountInUse, #7)
 *   -> TESTBANK emails the merchant a DKIM-signed credit alert for exactly that amount
 *   -> the alert is proven locally (the email never leaves this machine)
 *   -> a relayer key submits the proof: A's order is Verified, payment_verified is emitted
 *   -> platform B opens an order for that amount and submits the same alert: refused (AlreadyUsed, #110)
 *
 * Both platforms are test identities (nfa-e2e-platform-a, nfa-e2e-platform-b), funded by
 * friendbot on first run and used by alias only. Neither stands for a real company.
 *
 *   pnpm --filter @nofakealert/scripts e2e:attest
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
if (!dep.attest) throw new Error("deployments/testnet.json has no attest contract: run scripts/deploy-attest.sh");
const NET = ["--network", "testnet"];
const log = (...a: unknown[]) => console.log(...a);
const hex32 = (v: bigint) => v.toString(16).padStart(64, "0");

function run(args: string[]) {
  const r = spawnSync("stellar", args, { encoding: "utf8" });
  return { status: r.status, stdout: r.stdout.trim(), stderr: r.stderr };
}

function identity(name: string): string {
  try {
    return execFileSync("stellar", ["keys", "address", name], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch {
    execFileSync("stellar", ["keys", "generate", name, ...NET, "--fund"], { stdio: "ignore" });
    return execFileSync("stellar", ["keys", "address", name], { encoding: "utf8" }).trim();
  }
}

/** Sends (or, with send=false, simulates) an nfa-attest call. */
function attest(source: string, fn: string, args: string[], send = true) {
  const r = run(["contract", "invoke", ...NET, "--source", source, "--id", dep.attest, ...(send ? [] : ["--send=no"]), "--", fn, ...args]);
  return { ...r, tx: /tx\/([0-9a-f]{64})/.exec(r.stderr)?.[1] };
}

function must(r: ReturnType<typeof attest>, what: string) {
  if (r.status !== 0) throw new Error(`${what} failed:\n${r.stderr.slice(-2000)}`);
  return r;
}

function mustRefuse(r: ReturnType<typeof attest>, code: string, what: string) {
  if (r.status === 0 || !r.stderr.includes(code)) throw new Error(`expected ${what} (${code}), got:\n${r.stderr.slice(-1200)}`);
  log(`${what}: refused with ${code}`);
}

await initHasher();
const platformA = identity("nfa-e2e-platform-a");
const platformB = identity("nfa-e2e-platform-b");
identity("nfa-e2e-relayer");
log({ attest: dep.attest, platformA, platformB });

// The merchant's alert inbox is committed with a salt only the merchant (and its Teller) knows.
const alertAddress = "e2e.merchant@example.com";
const toSalt = BigInt("0x" + randomBytes(16).toString("hex"));
const nameSalt = BigInt("0x" + randomBytes(16).toString("hex"));
const terms = (amountKobo: bigint, addOffset: boolean) =>
  JSON.stringify({
    bank_id: "TESTBANK",
    recipient_email_hash: hex32(commitments.toAddress(alertAddress, toSalt)),
    recipient_last4: 3456,
    amount_kobo: Number(amountKobo),
    add_offset: addOffset,
    expires_in: 3600,
  });
const orderId = () => randomBytes(32).toString("hex");

// 1. Platform A opens an order for about N50,000; the contract adds a unique N1-999.
const idA = orderId();
const openA = must(attest("nfa-e2e-platform-a", "open_order", ["--platform", platformA, "--order_id", idA, "--terms", terms(5_000_000n, true)]), "open_order (A)");
const orderA = JSON.parse(openA.stdout);
const amount = BigInt(orderA.amount_kobo);
const reference = decodeReference(BigInt("0x" + orderA.reference));
if (!reference) throw new Error("order has no reference");
log("platform A open_order", { naira: Number(amount) / 100, reference, tx: openA.tx });

// 2. While A's order is open, no platform can open the same amount to the same merchant.
mustRefuse(attest("nfa-e2e-platform-b", "open_order", ["--platform", platformB, "--order_id", orderId(), "--terms", terms(amount, false)], false),
  "#7", "platform B, same merchant and amount while A is open (AmountInUse)");

// 3. The buyer pays; TESTBANK signs the merchant's credit alert. 4. Prove it locally.
const alertAt = Date.now();
const eml = signCreditAlert({ to: alertAddress, amountKobo: amount, last4: "3456", senderName: "TEST BUYER", narration: reference }, loadOrCreateKey());
const work = mkdtempSync(join(tmpdir(), "nfa-e2e-attest-"));
try {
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
  const proofArgs = ["--circuit_id", "tb_credit", "--proof-file-path", proofFile, "--public_inputs-file-path", piFile];

  // 5. Any key may submit: the proof alone decides, and the result is fixed to A's order.
  const sub = must(attest("nfa-e2e-relayer", "submit_proof", ["--platform", platformA, "--order_id", idA, ...proofArgs]), "submit_proof (A)");
  const verified = attest("nfa-e2e-relayer", "is_verified", ["--platform", platformA, "--order_id", idA], false).stdout;
  if (verified !== "true") throw new Error(`order A not verified: ${verified}`);
  log("platform A submit_proof: Verified", { tx: sub.tx, alert_to_verified_secs: Math.round((Date.now() - alertAt) / 1000) });

  // 6. The amount is free again, so B can open it, but the same alert can't verify B's order.
  const idB = orderId();
  const openB = must(attest("nfa-e2e-platform-b", "open_order", ["--platform", platformB, "--order_id", idB, "--terms", terms(amount, false)]), "open_order (B)");
  log("platform B open_order (same amount, after A verified)", { tx: openB.tx });
  mustRefuse(attest("nfa-e2e-relayer", "submit_proof", ["--platform", platformB, "--order_id", idB, ...proofArgs], false),
    "#110", "platform B, same alert (AlreadyUsed)");
  log("platform B cancel_order", must(attest("nfa-e2e-platform-b", "cancel_order", ["--platform", platformB, "--order_id", idB]), "cancel_order (B)").tx);

  const stats = attest("nfa-e2e-relayer", "platform_stats", ["--platform", platformA], false).stdout;
  log(JSON.stringify({ order_a: idA, naira: Number(amount) / 100, reference, platform_a_stats: JSON.parse(stats),
    txs: { open_order_a: openA.tx, submit_proof_a: sub.tx, open_order_b: openB.tx } }, null, 2));
} finally {
  rmSync(work, { recursive: true, force: true });
}
