import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { Noir, type CompiledCircuit, type InputMap } from "@noir-lang/noir_js";
import { decodePublicOutputs, type PublicOutputs } from "./outputs";
import { hexToBytes } from "./bytes";

const run = promisify(execFile);

/**
 * Flags the on-chain verifier requires (bb 6.1, D-028): verifier target `evm` = UltraHonk with a
 * Keccak transcript and zero knowledge (UltraKeccakZKFlavor). `evm-no-zk` would be the old flavour.
 */
export const BB_FLAGS = ["-t", "evm"] as const;

export interface NativeProof {
  proof: Uint8Array;
  publicInputs: Uint8Array;
  outputs: PublicOutputs;
  witnessMs: number;
  proveMs: number;
}

/**
 * Proves with the native `bb` binary (Teller's path: seconds instead of a browser's minutes).
 * The witness is solved in-process with noir_js, so nargo isn't needed at runtime. Inputs and
 * the witness are written to a private temp dir that is deleted afterwards; the email never
 * leaves this machine.
 */
export async function proveNative(
  circuit: CompiledCircuit,
  inputs: InputMap,
  bb = process.env.BB_PATH ?? "bb",
): Promise<NativeProof> {
  const dir = await mkdtemp(join(tmpdir(), "nfa-prove-"));
  try {
    const t0 = performance.now();
    const { witness } = await new Noir(circuit).execute(inputs);
    const t1 = performance.now();
    const circuitPath = join(dir, "circuit.json");
    await writeFile(circuitPath, JSON.stringify(circuit));
    await writeFile(join(dir, "witness.gz"), witness);
    try {
      // bb 6.x reads ./target/vk unless told to derive the key from the circuit.
      await run(bb, ["prove", ...BB_FLAGS, "--write_vk", "-b", circuitPath, "-w", join(dir, "witness.gz"), "-o", dir], { maxBuffer: 64 * 1024 * 1024 });
    } catch (e) {
      const err = e as { code?: number; signal?: string; stderr?: string };
      throw new Error(`bb prove failed (exit ${err.code ?? "?"}${err.signal ? `, signal ${err.signal}` : ""}): ${(err.stderr ?? "").trim().slice(-400)}`);
    }
    const t2 = performance.now();
    const proof = new Uint8Array(await readFile(join(dir, "proof")));
    const publicInputs = new Uint8Array(await readFile(join(dir, "public_inputs")));
    return { proof, publicInputs, outputs: decodePublicOutputs(publicInputs), witnessMs: t1 - t0, proveMs: t2 - t1 };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Proves with bb.js (WebAssembly) in Node: slower than the native binary but needs nothing
 * installed. Same flavour and output as the CLI (ZK UltraHonk, Keccak transcript).
 */
export async function proveWasm(circuit: CompiledCircuit, inputs: InputMap, threads = 4): Promise<NativeProof> {
  const { Barretenberg, UltraHonkBackend } = await import("@aztec-foundation/bb.js");
  const t0 = performance.now();
  const { witness } = await new Noir(circuit).execute(inputs);
  const t1 = performance.now();
  const api = await Barretenberg.new({ threads });
  const backend = new UltraHonkBackend(circuit.bytecode, api);
  try {
    const p = await backend.generateProof(witness, { verifierTarget: "evm" });
    const publicInputs = new Uint8Array(p.publicInputs.length * 32);
    p.publicInputs.forEach((h, i) => publicInputs.set(hexToBytes(h.replace(/^0x/, "").padStart(64, "0")), i * 32));
    return { proof: p.proof, publicInputs, outputs: decodePublicOutputs(publicInputs), witnessMs: t1 - t0, proveMs: performance.now() - t1 };
  } finally {
    await api.destroy();
  }
}

/** Verification key for a compiled circuit (what nfa-verifier stores per circuit id). */
export async function writeVk(circuit: CompiledCircuit, bb = process.env.BB_PATH ?? "bb"): Promise<Uint8Array> {
  const dir = await mkdtemp(join(tmpdir(), "nfa-vk-"));
  try {
    const circuitPath = join(dir, "circuit.json");
    await writeFile(circuitPath, JSON.stringify(circuit));
    await run(bb, ["write_vk", ...BB_FLAGS, "-b", circuitPath, "-o", dir]);
    return new Uint8Array(await readFile(join(dir, "vk")));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
