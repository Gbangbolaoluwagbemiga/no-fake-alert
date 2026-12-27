/**
 * Proves a bank alert natively with bb (any supported template) and writes proof, public
 * inputs and vk to an output folder. Runs entirely on this machine: the email is read from
 * disk and never sent anywhere. Prints timings, sizes, the alert's kind and time only.
 *
 *   pnpm --filter @nofakealert/scripts prove-alert --template gtbank_credit \
 *     --eml ~/nfa-private/gtbank-credit.eml --key ../fixtures/banks/gtbank.com-mail4.public.pem \
 *     --out ~/nfa-private/proofs/gtbank --to-salt 0x…
 *
 * For a real alert keep --out inside ~/nfa-private: the proof is zero-knowledge, but the
 * public outputs include the amount and time of the payment.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { CompiledCircuit, InputMap } from "@noir-lang/noir_js";
import { TEMPLATES as LIVE, ZENITH_CREDIT } from "@nofakealert/bank-templates";
import { buildAlertInputs, initHasher, modulusFromKey, proveNative, writeVk } from "@nofakealert/prover";

const { values } = parseArgs({
  options: {
    template: { type: "string" },
    "template-bank": { type: "string" },
    eml: { type: "string" },
    key: { type: "string" },
    out: { type: "string" },
    "to-salt": { type: "string", default: "0" },
    "name-salt": { type: "string", default: "0" },
  },
});
const root = join(import.meta.dirname, "..");
const TEMPLATES = [...LIVE, ZENITH_CREDIT];
const base = TEMPLATES.find((t) => t.circuit === values.template);
if (!base || !values.eml || !values.key || !values.out) {
  console.error(`usage: prove-alert --template <${TEMPLATES.map((t) => t.circuit).join("|")}> --eml <file> --key <pem> --out <dir> [--to-salt 0x..] [--template-bank <domain>]`);
  process.exit(2);
}
// Test fixtures sign under a made-up domain with GTBank's layout; the real registry never accepts them.
const template = values["template-bank"] ? { ...base, bankId: "LAYOUTBANK", dkimDomain: values["template-bank"], fromDomain: values["template-bank"] } : base;

await initHasher();
const circuit = JSON.parse(readFileSync(join(root, `circuits/target/${template.circuit}.json`), "utf8")) as CompiledCircuit;
const eml = readFileSync(resolve(values.eml), "utf8");
const modulus = modulusFromKey(readFileSync(resolve(values.key), "utf8"));
const toSalt = BigInt(values["to-salt"]!);
const built = buildAlertInputs(eml, template, modulus, { to: toSalt, name: BigInt(values["name-salt"]!) });

const p = await proveNative(circuit, built.inputs as unknown as InputMap);
const vk = await writeVk(circuit);
const out = resolve(values.out);
mkdirSync(out, { recursive: true, mode: 0o700 });
writeFileSync(join(out, "proof"), p.proof);
writeFileSync(join(out, "public_inputs"), p.publicInputs);
writeFileSync(join(out, "vk"), vk);
console.log(JSON.stringify({
  circuit: template.circuit,
  witnessMs: Math.round(p.witnessMs),
  proveMs: Math.round(p.proveMs),
  proofBytes: p.proof.length,
  vkBytes: vk.length,
  // Kind and time only: amounts and account digits of a real alert stay in --out.
  outputs: { kind: p.outputs.kind.toString(), timestamp: p.outputs.timestamp.toString(), recipientBound: p.outputs.recipientLast4 !== 0n || p.outputs.recipientNameHash !== 0n },
  out,
}, null, 2));
