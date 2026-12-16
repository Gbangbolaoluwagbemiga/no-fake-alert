/**
 * Node only (`@nofakealert/sdk/prove`): turns a bank alert `.eml` into a proof the escrow
 * accepts, on this machine. The email never leaves it; only the proof and its public outputs
 * (hashes and deal-public values, T20) do. Needs the `bb` CLI (scripts/install-noir-toolchain.sh)
 * or falls back to bb.js.
 */
import { readFile } from "node:fs/promises";
import type { CompiledCircuit, InputMap } from "@noir-lang/noir_js";
import { TESTBANK_CREDIT, TESTBANK_DEBIT, type BankTemplate } from "@nofakealert/bank-templates";
import { buildAlertInputs, initHasher, modulusFromKey, proveNative, proveWasm, type AlertFacts, type PublicOutputs } from "@nofakealert/prover";

export interface ProveAlertOptions {
  /** credit (releases a deal) or debit (claims payment). Default credit. */
  kind?: "credit" | "debit";
  /** The compiled circuit JSON (circuits/target/testbank_credit.json) or its path. */
  circuit: CompiledCircuit | string;
  /** The bank's DKIM public key (PEM), or its path. */
  bankKeyPem: string;
  /** Credit: the recipient's inbox salt. Debit proofs don't bind To:, so it is ignored. */
  toSalt?: bigint;
  nameSalt?: bigint;
  template?: BankTemplate;
  /** Path to `bb`; when it's missing, bb.js proves in-process (slower). */
  bb?: string;
}

export interface AlertProof {
  proof: Uint8Array;
  publicInputs: Uint8Array;
  outputs: PublicOutputs;
  facts: AlertFacts;
  proveMs: number;
}

const load = async (v: string) => (v.includes("\n") || v.startsWith("{") ? v : readFile(v, "utf8"));

export async function proveAlert(eml: string, o: ProveAlertOptions): Promise<AlertProof> {
  await initHasher();
  const kind = o.kind ?? "credit";
  const template = o.template ?? (kind === "debit" ? TESTBANK_DEBIT : TESTBANK_CREDIT);
  const circuit = typeof o.circuit === "string" ? (JSON.parse(await load(o.circuit)) as CompiledCircuit) : o.circuit;
  const modulus = modulusFromKey(await load(o.bankKeyPem));
  const { inputs, facts } = buildAlertInputs(eml, template, modulus, { to: kind === "debit" ? 1n : (o.toSalt ?? 0n), name: o.nameSalt ?? 0n });
  const t0 = Date.now();
  let r;
  try {
    r = await proveNative(circuit, inputs as unknown as InputMap, o.bb);
  } catch (e) {
    if (!/ENOENT|not found/i.test(String(e))) throw e;
    r = await proveWasm(circuit, inputs as unknown as InputMap);
  }
  return { proof: r.proof, publicInputs: r.publicInputs, outputs: r.outputs, facts, proveMs: Date.now() - t0 };
}
