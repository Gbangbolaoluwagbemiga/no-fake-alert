import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { Noir, type CompiledCircuit, type InputMap } from "@noir-lang/noir_js";
import { TESTBANK_DEBIT, templateFor } from "@nofakealert/bank-templates";
import { loadOrCreateKey, signDebitAlert } from "@nofakealert/testbank";
import { buildAlertInputs, commitments, encodeReference, initHasher, modulusFromKey, OUTPUT_NAMES } from "../src/index";

const root = join(import.meta.dirname, "../../..");
const modulus = modulusFromKey(readFileSync(join(root, "fixtures/testbank/keys/nfa2026.public.pem"), "utf8"));
const circuit = JSON.parse(readFileSync(join(root, "circuits/target/testbank_debit.json"), "utf8")) as CompiledCircuit;
const salts = { to: 0xabcdn, name: 0x5a17n };
const SESSION = "000013261216082211234567890123";
const alert = () =>
  signDebitAlert({ to: "buyer@example.com", amountKobo: 5_019_000n, last4: "1122", recipientLast4: "3456", recipientName: "NFA DEMO DESK", sessionId: SESSION, narration: "NFA-KKMMZG" }, loadOrCreateKey()).eml;

async function execute(eml: string) {
  const { inputs } = buildAlertInputs(eml, TESTBANK_DEBIT, modulus, salts);
  const { returnValue } = await new Noir(circuit).execute(inputs as unknown as InputMap);
  const v = (returnValue as string[]).map((x) => BigInt(x));
  return Object.fromEntries(OUTPUT_NAMES.map((n, i) => [n, v[i]!])) as Record<(typeof OUTPUT_NAMES)[number], bigint>;
}

beforeAll(async () => { await initHasher(); });

describe("testbank_debit circuit", () => {
  it("proves exactly the debit's facts: amount, payer account, recipient, session hash, reference", async () => {
    const o = await execute(alert());
    expect(o.kind).toBe(1n);
    expect(o.amountKobo).toBe(5_019_000n);
    expect(o.accountLast4).toBe(1122n);
    expect(o.recipientLast4).toBe(3456n);
    expect(o.recipientNameHash).toBe(commitments.name("NFA DEMO DESK", salts.name));
    expect(o.sessionIdHash).toBe(commitments.sessionId(SESSION));
    expect(o.reference).toBe(encodeReference("NFA-KKMMZG"));
    expect(o.senderNameHash).toBe(0n);
    expect(o.toHash).toBe(commitments.toAddress("buyer@example.com", salts.to));
  }, 60_000);

  it("T3: rejects a debit alert with one digit of the amount edited", async () => {
    await expect(execute(alert().replace("NGN 50,190.00", "NGN 50,790.00"))).rejects.toThrow();
  }, 60_000);

  it("T31: rejects a debit alert whose recipient account was edited to match the deal", async () => {
    await expect(execute(alert().replace("to ****3456", "to ****3457"))).rejects.toThrow();
  }, 60_000);

  it("rejects a debit alert whose session ID was edited (the arbiter's trace)", async () => {
    await expect(execute(alert().replace(SESSION, SESSION.replace(/0$/, "9").replace(/3$/, "4")))).rejects.toThrow();
  }, 60_000);

  it("the template router tells credit and debit apart by the signed Subject", () => {
    const subject = /^Subject: (.*)$/m.exec(alert())![1]!;
    expect(templateFor(subject)?.kind).toBe("debit");
  });
});
