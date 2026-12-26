/**
 * Checks the beta bank circuits (Access, Zenith) against the live testnet contracts: proves one
 * fictional alert per circuit, signed by a throwaway key, and asks the contracts about it (read-only).
 * Expected: the verifier accepts every proof, and the registry knows none of the keys, so none can pay.
 *   pnpm --filter @nofakealert/scripts beta-banks
 * Needs the compiled circuits (cd circuits && nargo compile --workspace) and bb 6.1.0 (BB_PATH).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { CompiledCircuit, InputMap } from "@noir-lang/noir_js";
import { accessCredit, zenithCredit } from "@nofakealert/bank-templates";
import { buildSubjectCreditInputs, initHasher, modulusFromKey, proveNative } from "@nofakealert/prover";
import { checkReceipt, TESTNET } from "@nofakealert/sdk";
import { signSubjectAlert, subjectBankKey, subjectBankTemplate } from "@nofakealert/testbank";

await initHasher();
let ok = true;
for (const [bank, make] of [["ACCESS", accessCredit], ["ZENITH", zenithCredit]] as const)
  for (const bits of [1024, 2048] as const) {
    const template = subjectBankTemplate(make(bits));
    const key = subjectBankKey(bits);
    const eml = signSubjectAlert({ to: "merchant@example.com", subject: `${template.subject.prefix}50,013.00${template.subject.suffix}` }, key.privateKeyPem);
    const circuit = JSON.parse(readFileSync(join(import.meta.dirname, `../circuits/target/${template.circuit}.json`), "utf8")) as CompiledCircuit;
    const p = await proveNative(circuit, buildSubjectCreditInputs(eml, template, modulusFromKey(key.publicKeyPem), { to: 7n }).inputs as unknown as InputMap);
    const id = TESTNET.betaCircuits[bank][bits];
    const r = await checkReceipt({ circuit: id, proof: p.proof, publicInputs: p.publicInputs }, TESTNET);
    const good = r.ok && r.facts.bankId === bank && r.facts.amountKobo === 5_001_300n && r.facts.kind === "credit" && !r.keyRegistered;
    ok &&= good;
    console.log(`${good ? "ok  " : "FAIL"} ${id}: proof ${p.proof.length} bytes in ${(p.proveMs / 1000).toFixed(1)} s; ${r.ok ? `verifier accepted it (${r.facts.bankId}), key registered: ${r.keyRegistered}` : r.reason}`);
  }
process.exit(ok ? 0 : 1);
