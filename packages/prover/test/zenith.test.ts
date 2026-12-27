import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { Noir, type CompiledCircuit, type InputMap } from "@noir-lang/noir_js";
import { TEMPLATES, ZENITH_CREDIT, ZENITH_NAME_TO_ACCOUNT, ZENITH_SUBJECT } from "@nofakealert/bank-templates";
import { HOLDER_DOMAIN, HOLDER_TEMPLATE, signHolderAlert, subjectBankKey, type HolderAlert } from "@nofakealert/testbank";
import { buildAlertInputs, buildZenithCreditInputs, commitments, initHasher, keyHash, modulusFromKey, OUTPUT_NAMES, type ZenithCreditCircuitInputs } from "../src/index";

const root = join(import.meta.dirname, "../../..");
const key = subjectBankKey(2048);
const modulus = modulusFromKey(key.publicKeyPem);
let circuit: CompiledCircuit;

async function run(inputs: ZenithCreditCircuitInputs) {
  const { returnValue } = await new Noir(circuit).execute(inputs as unknown as InputMap);
  const v = (returnValue as string[]).map((x) => BigInt(x));
  return Object.fromEntries(OUTPUT_NAMES.map((n, i) => [n, v[i]!])) as Record<(typeof OUTPUT_NAMES)[number], bigint>;
}
const build = (a: HolderAlert = {}, salt = 7n) => buildZenithCreditInputs(signHolderAlert(a, key.privateKeyPem), HOLDER_TEMPLATE, modulus, { to: salt });

beforeAll(async () => {
  await initHasher();
  circuit = JSON.parse(readFileSync(join(root, "circuits/target/zenith_credit.json"), "utf8")) as CompiledCircuit;
});

describe("Zenith credit circuit (fictional domain, test key)", () => {
  it("fixed bank text is identical in the circuit and in TypeScript", () => {
    const src = readFileSync(join(root, "circuits/zenith_credit/src/main.nr"), "utf8");
    expect(src).toContain(`NAME_TO_ACCOUNT: [u8; ${ZENITH_NAME_TO_ACCOUNT.length}] = ${JSON.stringify(ZENITH_NAME_TO_ACCOUNT)}`);
    expect(src).toContain(`SUBJECT_PREFIX: [u8; ${ZENITH_SUBJECT.prefix.length}] = "${ZENITH_SUBJECT.prefix}"`);
  });

  it("stays out of the templates Teller acts on: its deals commit to an inbox, not a holder", () => {
    expect(TEMPLATES).not.toContain(ZENITH_CREDIT);
  });

  it("proves the amount, kind, time, key, domains and account holder", async () => {
    const { inputs, facts } = build();
    expect(facts).toMatchObject({ amountKobo: 5_001_300n, kind: "credit" });
    expect(await run(inputs)).toMatchObject({
      amountKobo: 5_001_300n, kind: 0n, keyHash: keyHash(modulus),
      toHash: commitments.accountHolder("012", "789", "ADA FICTIONAL CUSTOMER", 7n),
      dkimDomainHash: commitments.dkimDomain(HOLDER_DOMAIN), fromDomainHash: commitments.fromDomain(HOLDER_DOMAIN),
      timestamp: BigInt(Date.parse("2026-12-26T09:15:00Z") / 1000), reference: 0n, accountLast4: 0n, senderNameHash: 0n,
    });
  }, 120_000);

  it("T30: another holder, another account or another salt gives a different recipient", async () => {
    const mine = (await run(build().inputs)).toHash;
    for (const inputs of [build({ name: "BAYO FICTIONAL CUSTOMER" }).inputs, build({ account: "012****788" }).inputs, build({ account: "013****789" }).inputs, build({}, 8n).inputs])
      expect((await run(inputs)).toHash).not.toBe(mine);
    // An address that spells the same text can't stand in for a holder.
    expect(commitments.toAddress("012789ada", 7n)).not.toBe(commitments.accountHolder("012", "789", "ada", 7n));
  }, 120_000);

  it("T30: a narration that imitates the account block is ignored, and a late block is refused", async () => {
    const fake = `<p>Dear <strong>EVE${ZENITH_NAME_TO_ACCOUNT}999****999</td>`;
    const { inputs } = build({ description: fake });
    expect((await run(inputs)).toHash).toBe(commitments.accountHolder("012", "789", "ADA FICTIONAL CUSTOMER", 7n));
    const text = String.fromCharCode(...inputs.tail.slice(0, inputs.tail_len));
    await expect(run({ ...inputs, holder_at: text.lastIndexOf("<p>Dear <strong>"), name_len: 3 })).rejects.toThrow(/greeting too late/);
    expect(() => build({ preamblePad: 2100 })).toThrow(/isn't where Zenith puts it/);
  }, 120_000);

  it("T3: an edited amount, an edited name or another key is refused", async () => {
    const { inputs } = build();
    const storage = [...inputs.header.storage];
    storage[inputs.subject_field.index + "subject:".length + ZENITH_SUBJECT.prefix.length] = "9".charCodeAt(0);
    await expect(run({ ...inputs, header: { ...inputs.header, storage } })).rejects.toThrow();
    const tail = [...inputs.tail];
    tail[inputs.holder_at + "<p>Dear <strong>".length] = "E".charCodeAt(0);
    await expect(run({ ...inputs, tail })).rejects.toThrow(/signed body hash/);
    const eml = signHolderAlert({}, key.privateKeyPem);
    await expect(run(buildZenithCreditInputs(eml, HOLDER_TEMPLATE, modulusFromKey(subjectBankKey(2048).publicKeyPem), { to: 7n }).inputs)).rejects.toThrow();
    expect(() => buildZenithCreditInputs(eml.replace("ADA FICTIONAL", "EVE FICTIONAL"), HOLDER_TEMPLATE, modulus, { to: 7n })).toThrow(/signed body hash/);
  }, 120_000);

  it("refuses debit alerts, added Subject text and odd amounts, also when forced past the builder", async () => {
    const loose = { ...HOLDER_TEMPLATE, parseSubject: () => ({ amount: "50,013.00", last4: "", name: "", narration: "" }) };
    for (const subject of ["ZENITH BANK TRANSACTION ALERT[DEBIT:NGN50,013.00]", "ZENITH BANK TRANSACTION ALERT[CREDIT:NGN50,013.00] REVERSED", "RE: ZENITH BANK TRANSACTION ALERT[CREDIT:NGN50,013.00]"]) {
      expect(() => build({ subject })).toThrow(/does not match the template/);
      const forced = buildZenithCreditInputs(signHolderAlert({ subject }, key.privateKeyPem), loose, modulus, { to: 7n });
      await expect(run(forced.inputs)).rejects.toThrow(/unexpected/);
    }
    for (const amount of ["1000,000.00", "50,013", ""]) expect(() => build({ amount })).toThrow(/does not match the template/);
  }, 120_000);

  it("T6: mail signed by the same key from another mailbox is refused, by the builder and the circuit", async () => {
    expect(() => build({ from: `staff.member@${HOLDER_DOMAIN}` })).toThrow(/mailbox/);
    const { sender: _sender, ...anySender } = HOLDER_TEMPLATE;
    for (const from of [`staff.member@${HOLDER_DOMAIN}`, `not-ebusinessgroup@${HOLDER_DOMAIN}`]) {
      const forced = buildZenithCreditInputs(signHolderAlert({ from }, key.privateKeyPem), anySender, modulus, { to: 7n });
      await expect(run(forced.inputs)).rejects.toThrow(/unexpected bytes/);
    }
  }, 120_000);

  it("T4, T5, T27: l=, duplicate headers and other signers are refused", () => {
    expect(() => build({ extraTag: "l=10; " })).toThrow(/l= tag/);
    expect(() => build({ extraHeaders: ["Subject: x"], signedHeaders: "from:subject:subject:date" })).toThrow(/signed more than once/);
    expect(() => build({ signer: "amazonses.com" })).toThrow(/no DKIM signature from/);
    expect(() => build({ signedHeaders: "from:subject" })).toThrow(/"date" is not a signed header/);
  });

  it("refuses an unmasked or malformed account and a name that would wrap", () => {
    expect(() => build({ account: "0123456789" })).toThrow(/account number isn't in Zenith's format/);
    expect(() => build({ name: "A".repeat(47) })).toThrow(/46 characters/);
  });

  it("buildAlertInputs picks this builder", () => {
    expect(buildAlertInputs(signHolderAlert({}, key.privateKeyPem), HOLDER_TEMPLATE, modulus, { to: 7n, name: 0n }).facts.amountKobo).toBe(5_001_300n);
  });
});
