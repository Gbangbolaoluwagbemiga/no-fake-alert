import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { Noir, type CompiledCircuit, type InputMap } from "@noir-lang/noir_js";
import { ACCESS_SUBJECT, TEMPLATES, ZENITH_SUBJECT, accessCredit, zenithCredit, type SubjectCreditTemplate } from "@nofakealert/bank-templates";
import { SUBJECT_DOMAIN, signSubjectAlert, subjectBankKey, subjectBankTemplate, type SubjectAlert } from "@nofakealert/testbank";
import { buildAlertInputs, buildSubjectCreditInputs, commitments, identifyAlert, initHasher, keyHash, modulusFromKey, OUTPUT_NAMES, type SubjectCreditCircuitInputs } from "../src/index";

const root = join(import.meta.dirname, "../../..");
const to = "merchant@example.com";
const keys = { 1024: subjectBankKey(1024), 2048: subjectBankKey(2048) } as const;
const circuits = new Map<string, CompiledCircuit>();

async function run(t: SubjectCreditTemplate, inputs: SubjectCreditCircuitInputs) {
  if (!circuits.has(t.circuit)) circuits.set(t.circuit, JSON.parse(readFileSync(join(root, `circuits/target/${t.circuit}.json`), "utf8")) as CompiledCircuit);
  const { returnValue } = await new Noir(circuits.get(t.circuit)!).execute(inputs as unknown as InputMap);
  const v = (returnValue as string[]).map((x) => BigInt(x));
  return Object.fromEntries(OUTPUT_NAMES.map((n, i) => [n, v[i]!])) as Record<(typeof OUTPUT_NAMES)[number], bigint>;
}
const BANKS = [
  { name: "Access", make: accessCredit, subject: (a: string) => `AccessAlert Transaction Alert [Credit: ${a} NGN]`, debit: "AccessAlert Transaction Alert [Debit: 50,013.00 NGN]" },
  { name: "Zenith", make: zenithCredit, subject: (a: string) => `ZENITH BANK TRANSACTION ALERT[CREDIT:NGN${a}]`, debit: "ZENITH BANK TRANSACTION ALERT[DEBIT:NGN50,013.00]" },
] as const;
const cases = BANKS.flatMap((b) => ([1024, 2048] as const).map((bits) => ({ ...b, bits, label: `${b.name} ${bits}-bit` })));

beforeAll(async () => { await initHasher(); });

describe("Access and Zenith templates (beta)", () => {
  it("Subject text is identical in the circuits and in TypeScript", () => {
    for (const [pkg, s] of [["access_credit", ACCESS_SUBJECT], ["zenith_credit", ZENITH_SUBJECT]] as const)
      for (const bits of [1024, 2048]) {
        const src = readFileSync(join(root, `circuits/${pkg}_${bits}/src/main.nr`), "utf8");
        expect(src).toContain(`SUBJECT_PREFIX: [u8; ${s.prefix.length}] = "${s.prefix}"`);
        expect(src).toContain(`SUBJECT_SUFFIX: [u8; ${s.suffix.length}] = "${s.suffix}"`);
      }
  });

  it("stay out of the templates Teller acts on until a real alert confirms them", () => {
    expect(TEMPLATES.map((t) => t.bankId)).not.toEqual(expect.arrayContaining(["ACCESS"]));
    expect(TEMPLATES.map((t) => t.bankId)).not.toEqual(expect.arrayContaining(["ZENITH"]));
  });
});

describe.each(cases)("$label credit circuit (fictional domain, test key)", ({ make, bits, subject, debit }) => {
  const template = subjectBankTemplate(make(bits));
  const key = keys[bits];
  const modulus = modulusFromKey(key.publicKeyPem);
  const eml = (a: Partial<SubjectAlert> = {}) => signSubjectAlert({ to, subject: subject("50,013.00"), ...a }, key.privateKeyPem);
  const build = (a: Partial<SubjectAlert> = {}) => buildSubjectCreditInputs(eml(a), template, modulus, { to: 7n });

  it("proves the amount, kind, time, key, domains and salted To:", async () => {
    const { inputs, facts } = build();
    expect(facts).toMatchObject({ amountKobo: 5_001_300n, kind: "credit", toAddress: to });
    expect(identifyAlert(eml(), [SUBJECT_DOMAIN])).toMatchObject({ domain: SUBJECT_DOMAIN, kind: "credit" });
    const out = await run(template, inputs);
    expect(out).toMatchObject({
      amountKobo: 5_001_300n, kind: 0n, keyHash: keyHash(modulus), toHash: commitments.toAddress(to, 7n),
      dkimDomainHash: commitments.dkimDomain(SUBJECT_DOMAIN), fromDomainHash: commitments.fromDomain(SUBJECT_DOMAIN),
      timestamp: BigInt(Date.parse("2026-12-26T09:15:00Z") / 1000), reference: 0n, accountLast4: 0n, senderNameHash: 0n,
    });
  }, 120_000);

  it("reads amounts printed with or without separators, and refuses a mix", async () => {
    for (const [printed, kobo] of [["50013.00", 5_001_300n], ["53.75", 5_375n], ["1,250,013.00", 125_001_300n]] as const) {
      const { inputs, facts } = build({ subject: subject(printed) });
      expect(facts.amountKobo).toBe(kobo);
      expect((await run(template, inputs)).amountKobo).toBe(kobo);
    }
    for (const bad of ["1000,000.00", "50,013", "50.013,00", ""]) expect(() => build({ subject: subject(bad) })).toThrow(/does not match the template/);
  }, 120_000);

  it("T3: one edited digit, or another key, breaks the signature", async () => {
    const { inputs } = build();
    const storage = [...inputs.header.storage];
    const at = inputs.fields.subject_field.index + "subject:".length + template.subject.prefix.length;
    expect(String.fromCharCode(storage[at]!)).toBe("5");
    storage[at] = "9".charCodeAt(0);
    await expect(run(template, { ...inputs, header: { ...inputs.header, storage } })).rejects.toThrow(/Cannot satisfy constraint|DKIM signature invalid/);
    const other = buildSubjectCreditInputs(eml(), template, modulusFromKey(subjectBankKey(bits).publicKeyPem), { to: 7n });
    await expect(run(template, other.inputs)).rejects.toThrow();
  }, 120_000);

  it("refuses a debit alert, text around the bank's wording, and a misreported amount length", async () => {
    expect(() => build({ subject: debit })).toThrow(/does not match the template/);
    expect(() => build({ subject: `${subject("50,013.00")} REVERSED` })).toThrow(/does not match the template/);
    expect(() => build({ subject: `Fwd: ${subject("50,013.00")}` })).toThrow(/does not match the template/);
    // Forced past the builder with a validly signed debit alert, the circuit refuses it too.
    const loose = { ...template, parseSubject: () => ({ amount: "50,013.00", last4: "", name: "", narration: "" }) };
    for (const s of [debit, `${subject("50,013.00")} REVERSED`]) {
      const forced = buildSubjectCreditInputs(eml({ subject: s }), loose, modulus, { to: 7n });
      await expect(run(template, forced.inputs)).rejects.toThrow(/unexpected/);
    }
    const { inputs } = build();
    await expect(run(template, { ...inputs, fields: { ...inputs.fields, amount_len: 8 } })).rejects.toThrow();
  }, 120_000);

  it("T4, T5, T6, T27, T30: l=, duplicate headers, other signers and an unsigned To: are refused", () => {
    expect(() => build({ extraTag: "l=10; " })).toThrow(/l= tag/);
    expect(() => build({ extraHeaders: [`Subject: ${subject("90,013.00")}`], signedHeaders: "from:to:subject:subject:date" })).toThrow(/signed more than once/);
    expect(() => build({ signer: "evil.test" })).toThrow(/no DKIM signature from/);
    expect(() => build({ signer: "amazonses.com" })).toThrow(/no DKIM signature from/);
    expect(() => build({ signedHeaders: "from:subject:date" })).toThrow(/"to" is not a signed header/);
  });

  it("T6, T30: a different From domain or To address gives different public outputs", async () => {
    const mine = await run(template, build().inputs);
    const out = await run(template, build({ from: "no_reply@other.test", to: "buyer@example.com" }).inputs);
    expect(out.fromDomainHash).not.toBe(mine.fromDomainHash);
    expect(out.toHash).not.toBe(mine.toHash);
  }, 120_000);

  it("refuses a key of the other size", () => {
    const o = keys[bits === 1024 ? 2048 : 1024];
    expect(() => buildAlertInputs(signSubjectAlert({ to, subject: subject("50,013.00") }, o.privateKeyPem), template, modulusFromKey(o.publicKeyPem), { to: 7n, name: 0n })).toThrow(/template expects/);
  });
});
