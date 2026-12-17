/// <reference lib="webworker" />
/**
 * In-browser prover. Runs noir_js (witness) and bb.js (UltraHonk, Keccak transcript, zero-knowledge
 * flavour, which the on-chain verifier is registered for; D-028) off the main thread.
 *
 * Privacy: the email arrives by postMessage and is only ever parsed and hashed here. This
 * worker fetches exactly two static files (the compiled circuit and TestBank's public key)
 * and bb.js's public proving parameters (CRS); no request carries email bytes. The e2e
 * test checks every request made while proving.
 *
 * The CRS is served by this site (/crs, fetched and SHA-256-checked at build time by
 * scripts/fetch-crs.mjs), so proving doesn't depend on Aztec's CDN being reachable from the
 * visitor's network. bb.js hard-codes its CDN hosts, so its requests are redirected here, with
 * the original URL as a fallback.
 */
import { Noir, type CompiledCircuit, type InputMap } from "@noir-lang/noir_js";
import { Barretenberg, UltraHonkBackend } from "@aztec-foundation/bb.js";
import { TESTBANK_CREDIT, TESTBANK_DEBIT } from "@nofakealert/bank-templates";
import { buildCreditInputs, decodePublicOutputs, decodeReference, hexToBytes, initHasher, modulusFromKey } from "@nofakealert/prover/browser";

export type ProveRequest = { eml: string; salts: { to: string; name: string }; kind?: "credit" | "debit" };
export type ProveMessage =
  | { type: "stage"; stage: "loading" | "parsing" | "witness" | "proving"; at: number }
  | { type: "facts"; amountKobo: string; reference: string | null; last4: string; to: string; date: string }
  | {
      type: "done";
      proof: Uint8Array;
      publicInputs: Uint8Array;
      outputs: Record<string, string>;
      witnessMs: number;
      proveMs: number;
      threads: number;
    }
  | { type: "error"; message: string };

const CRS_HOSTS = ["https://crs.aztec-cdn.foundation/", "https://crs.aztec-labs.com/"];
const networkFetch = self.fetch.bind(self);
self.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const host = CRS_HOSTS.find((h) => url.startsWith(h));
  if (host) {
    try {
      const r = await networkFetch(`/crs/${url.slice(host.length)}`, init);
      if (r.ok) return r;
    } catch {
      // fall through to the CDN
    }
  }
  return networkFetch(input, init);
};

const circuits: Partial<Record<"credit" | "debit", CompiledCircuit>> = {};
let pem: string | null = null;

const post = (m: ProveMessage, transfer: Transferable[] = []) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m, transfer);

self.onmessage = async (ev: MessageEvent<ProveRequest>) => {
  try {
    post({ type: "stage", stage: "loading", at: performance.now() });
    const kind = ev.data.kind ?? "credit";
    const circuit = (circuits[kind] ??= (await (await fetch(`/circuits/testbank_${kind}.json`)).json()) as CompiledCircuit);
    const template = kind === "debit" ? TESTBANK_DEBIT : TESTBANK_CREDIT;
    pem ??= await (await fetch("/circuits/testbank-nfa2026.pem")).text();
    await initHasher();

    post({ type: "stage", stage: "parsing", at: performance.now() });
    const { inputs, facts } = buildCreditInputs(ev.data.eml, template, modulusFromKey(pem), {
      to: BigInt(ev.data.salts.to),
      name: BigInt(ev.data.salts.name),
    });
    post({
      type: "facts",
      amountKobo: facts.amountKobo.toString(),
      reference: /^NFA-[A-Z0-9]{6}$/.exec(facts.narration.trim())?.[0] ?? null,
      last4: facts.last4,
      to: facts.toAddress,
      date: facts.date.trim(),
    });

    post({ type: "stage", stage: "witness", at: performance.now() });
    const t0 = performance.now();
    const { witness } = await new Noir(circuit).execute(inputs as unknown as InputMap);
    const t1 = performance.now();

    post({ type: "stage", stage: "proving", at: performance.now() });
    const threads = self.crossOriginIsolated ? Math.min(navigator.hardwareConcurrency || 4, 8) : 1;
    const api = await Barretenberg.new({ threads });
    let p: Awaited<ReturnType<UltraHonkBackend["generateProof"]>>;
    try {
      p = await new UltraHonkBackend(circuit.bytecode, api).generateProof(witness, { verifierTarget: "evm" });
    } finally {
      await api.destroy();
    }
    const t2 = performance.now();

    const publicInputs = new Uint8Array(p.publicInputs.length * 32);
    p.publicInputs.forEach((h, i) => publicInputs.set(hexToBytes(h.replace(/^0x/, "").padStart(64, "0")), i * 32));
    const outs = decodePublicOutputs(publicInputs);
    const outputs = Object.fromEntries(Object.entries(outs).map(([k, v]) => [k, v.toString()]));
    outputs.referenceText = decodeReference(outs.reference) ?? "";
    post({ type: "done", proof: p.proof, publicInputs, outputs, witnessMs: t1 - t0, proveMs: t2 - t1, threads }, [p.proof.buffer, publicInputs.buffer]);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    post({ type: "error", message: /Cannot satisfy constraint|assert/i.test(msg) ? "The circuit rejected this email: it isn't a valid, unedited TestBank alert of the expected kind." : msg });
  }
};
