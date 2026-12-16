import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { Noir, type CompiledCircuit, type InputMap } from "@noir-lang/noir_js";
import { TESTBANK_CREDIT, type BankTemplate } from "@nofakealert/bank-templates";
import { loadOrCreateKey, signCreditAlert } from "@nofakealert/testbank";
import { buildCreditInputs, dkimSignatures, initHasher, modulusFromKey, parseMessage, pickBankSignature } from "../src/index";

/** T27 at the prover: with several DKIM signatures, only the bank's own d= is ever used. */
const root = join(import.meta.dirname, "../../..");
const modulus = modulusFromKey(readFileSync(join(root, "fixtures/testbank/keys/nfa2026.public.pem"), "utf8"));
const circuit = JSON.parse(readFileSync(join(root, "circuits/target/testbank_credit.json"), "utf8")) as CompiledCircuit;
const genuine = () => signCreditAlert({ to: "desk@merchant.example", amountKobo: 5_019_000n, last4: "3456", senderName: "TEST BUYER", narration: "NFA-KKMMZG" }, loadOrCreateKey());
// What an email service adds on top: its own signature for its own domain (it signs every customer's mail).
const SES = "DKIM-Signature: v=1; a=rsa-sha256; q=dns/txt; c=relaxed/simple; s=ug7nbtf4gccmlpwj322ax3p6ow6yfsug; d=amazonses.com; t=1797400000; h=From:To:Subject:Date; bh=47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=; b=AAAA\r\n";

beforeAll(async () => { await initHasher(); });

describe("T27: shared email-service signatures are never used", () => {
  it("with both a bank and an amazonses.com signature, picks the bank's and the proof still works", async () => {
    const eml = SES + genuine();
    const sigs = dkimSignatures(parseMessage(eml));
    expect(sigs.map((s) => s.domain).sort()).toEqual(["alerts.testbank.nfa", "amazonses.com"]);
    expect(pickBankSignature(sigs, TESTBANK_CREDIT).domain).toBe("alerts.testbank.nfa");
    const { inputs } = buildCreditInputs(eml, TESTBANK_CREDIT, modulus, { to: 1n, name: 0n });
    await expect(new Noir(circuit).execute(inputs as unknown as InputMap)).resolves.toBeTruthy();
  });

  it("with only a shared-provider signature, refuses to build inputs at all", () => {
    const onlySes = SES + genuine().replace(/^DKIM-Signature:[\s\S]*?\r\n(?=\S)/m, "");
    expect(dkimSignatures(parseMessage(onlySes)).map((s) => s.domain)).toEqual(["amazonses.com"]);
    expect(() => buildCreditInputs(onlySes, TESTBANK_CREDIT, modulus, { to: 1n, name: 0n })).toThrow(/no DKIM signature from alerts.testbank.nfa/);
  });

  it("a template misconfigured to trust a shared provider is refused", () => {
    const bad: BankTemplate = { ...TESTBANK_CREDIT, dkimDomain: "amazonses.com" };
    expect(() => pickBankSignature(dkimSignatures(parseMessage(SES + genuine())), bad)).toThrow(/shared email-service domain/);
  });
});
