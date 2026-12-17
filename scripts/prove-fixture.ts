/**
 * Proves a TESTBANK alert natively and writes the artifacts the contract tests use:
 *   contracts/fixtures/testbank_credit/{vk,proof,public_inputs}
 * Run: pnpm tsx scripts/prove-fixture.ts [alert.eml]
 * Needs: circuits compiled (cd circuits && nargo compile) and bb 6.1.0 on PATH (proofs use the zero-knowledge UltraKeccakZK flavour, D-028).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CompiledCircuit, InputMap } from "@noir-lang/noir_js";
import { TESTBANK_CREDIT } from "@nofakealert/bank-templates";
import { buildCreditInputs, decodeReference, initHasher, modulusFromKey, proveNative, writeVk } from "@nofakealert/prover";

const root = join(import.meta.dirname, "..");
const emlPath = process.argv[2] ?? join(root, "fixtures/testbank/credit-50013.eml");
const circuit = JSON.parse(readFileSync(join(root, "circuits/target/testbank_credit.json"), "utf8")) as CompiledCircuit;
const modulus = modulusFromKey(readFileSync(join(root, "fixtures/testbank/keys/nfa2026.public.pem"), "utf8"));

await initHasher();
const { inputs, facts } = buildCreditInputs(readFileSync(emlPath, "utf8"), TESTBANK_CREDIT, modulus, {
  to: BigInt(process.env.TO_SALT ?? "0x1234567890abcdef"),
  name: BigInt(process.env.NAME_SALT ?? "0xfeed"),
});
const p = await proveNative(circuit, inputs as unknown as InputMap);
const vk = await writeVk(circuit);
const out = join(root, "contracts/fixtures/testbank_credit");
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "proof"), p.proof);
writeFileSync(join(out, "public_inputs"), p.publicInputs);
writeFileSync(join(out, "vk"), vk);
console.log(JSON.stringify({
  amountKobo: p.outputs.amountKobo.toString(),
  last4: p.outputs.accountLast4.toString(),
  reference: decodeReference(p.outputs.reference),
  timestamp: new Date(Number(p.outputs.timestamp) * 1000).toISOString(),
  witnessMs: Math.round(p.witnessMs),
  proveMs: Math.round(p.proveMs),
  proofBytes: p.proof.length,
  vkBytes: vk.length,
  publicInputs: p.publicInputs.length / 32,
  expectedAmount: facts.amountKobo.toString(),
}, null, 2));
