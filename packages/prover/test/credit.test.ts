import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { Noir, type CompiledCircuit, type InputMap } from "@noir-lang/noir_js";
import { TESTBANK_CREDIT } from "@nofakealert/bank-templates";
import { generateKeyPairSync } from "node:crypto";
import {
  buildCreditInputs,
  commitments,
  encodeReference,
  initHasher,
  keyHash,
  modulusFromKey,
  OUTPUT_NAMES,
  utf8,
  hashString,
  TAG,
} from "../src/index.js";

const root = join(import.meta.dirname, "../../..");
const eml = readFileSync(join(root, "fixtures/testbank/credit-50013.eml"), "utf8");
const modulus = modulusFromKey(readFileSync(join(root, "fixtures/testbank/keys/nfa2026.public.pem"), "utf8"));
const circuit = JSON.parse(readFileSync(join(root, "circuits/target/testbank_credit.json"), "utf8")) as CompiledCircuit;
const salts = { to: 0x1234567890abcdefn, name: 0xfeedn };

async function execute(text: string, mod = modulus) {
  const { inputs } = buildCreditInputs(text, TESTBANK_CREDIT, mod, salts);
  const { returnValue } = await new Noir(circuit).execute(inputs as unknown as InputMap);
  const values = (returnValue as string[]).map((v) => BigInt(v));
  return Object.fromEntries(OUTPUT_NAMES.map((n, i) => [n, values[i]!])) as Record<(typeof OUTPUT_NAMES)[number], bigint>;
}

beforeAll(async () => {
  await initHasher();
});

describe("Poseidon2 commitments match the circuit", () => {
  it("matches the Noir test vector (circuits/lib/src/hash.nr test_vector_hash_string)", () => {
    const h = hashString(TAG.DKIM_DOMAIN, utf8("alerts.testbank.nfa"), 64, 3);
    expect("0x" + h.toString(16).padStart(64, "0")).toBe("0x09d2e99b0bfb11906ffe2db39768827f7d5aa1c4691cc30ce1c7a5d8ed70e7af");
  });
});

describe("testbank_credit circuit", () => {
  it("proves exactly the facts in the signed alert", async () => {
    const out = await execute(eml);
    expect(out.kind).toBe(0n);
    expect(out.amountKobo).toBe(5_001_300n);
    expect(out.accountLast4).toBe(3456n);
    expect(out.reference).toBe(encodeReference("NFA-7F3K2Q"));
    expect(out.timestamp).toBe(BigInt(Date.parse("2026-12-15T17:00:00Z") / 1000));
    expect(out.keyHash).toBe(keyHash(modulus));
    expect(out.dkimDomainHash).toBe(commitments.dkimDomain("alerts.testbank.nfa"));
    expect(out.fromDomainHash).toBe(commitments.fromDomain("testbank.nfa"));
    expect(out.toHash).toBe(commitments.toAddress("ade.merchant@example.com", salts.to));
    expect(out.senderNameHash).toBe(commitments.name("ADEBAYO TUNDE", salts.name));
    expect(out.recipientLast4).toBe(0n);
    expect(out.sessionIdHash).toBe(0n);
    expect(out.nullifier).not.toBe(0n);
  });

  it("outputs a different to_hash for a different recipient salt, so hashes can't be linked across deals", async () => {
    const { inputs } = buildCreditInputs(eml, TESTBANK_CREDIT, modulus, { ...salts, to: 99n });
    const { returnValue } = await new Noir(circuit).execute(inputs as unknown as InputMap);
    expect(BigInt((returnValue as string[])[3]!)).toBe(commitments.toAddress("ade.merchant@example.com", 99n));
  });

  it("T3: rejects an alert with one digit edited", async () => {
    await expect(execute(eml.replace("NGN 50,013.00", "NGN 90,013.00"))).rejects.toThrow();
  });

  it("T30: rejects an alert re-addressed to someone else", async () => {
    await expect(execute(eml.replace("To: ade.merchant@example.com", "To: buyer@example.com"))).rejects.toThrow();
  });

  it("rejects a signature checked against the wrong key", async () => {
    const other = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ type: "spki", format: "pem" }).toString();
    await expect(execute(eml, modulusFromKey(other))).rejects.toThrow();
  });
});
