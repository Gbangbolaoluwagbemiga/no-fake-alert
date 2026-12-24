import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { Noir, type CompiledCircuit, type InputMap } from "@noir-lang/noir_js";
import {
  OPAY_ACCOUNT_ROW, OPAY_ACCOUNT_TO_AMOUNT, OPAY_AMOUNT_TO_TXNO, OPAY_DATE_END, OPAY_DEBIT, OPAY_NAME_ROW, OPAY_TXNO_TO_DATE, parseOpayDate,
} from "@nofakealert/bank-templates";
import { buildOpayDebitInputs, commitments, initHasher, modulusFromKey, OUTPUT_NAMES, parseMessage, relaxedBody, sha256Midstate, type OpayDebitCircuitInputs } from "../src/index";
import { OPAY_LAYOUT_TEMPLATE, opayLayoutKey, opayRows, signOpayLayoutAlert, type OpayLayoutAlert } from "@nofakealert/testbank";

const root = join(import.meta.dirname, "../../..");
const circuit = JSON.parse(readFileSync(join(root, "circuits/target/opay_debit.json"), "utf8")) as CompiledCircuit;
const key = opayLayoutKey();
const modulus = modulusFromKey(key.publicKeyPem);
const base: OpayLayoutAlert = {
  to: "payer@example.com",
  name: "ADA FICTIONAL MERCHANT",
  bank: "Guaranty Trust Bank",
  account: "0123453456",
  amount: "50,013.00",
  transactionNo: "123456789012345678901234",
  date: "Dec 24th, 2026 10:15:00",
};
const salts = { to: 1n, name: 0xabcn };
const eml = (a: Partial<OpayLayoutAlert> = {}) => signOpayLayoutAlert({ ...base, ...a }, key.privateKeyPem);
const build = (a: Partial<OpayLayoutAlert> = {}) => buildOpayDebitInputs(eml(a), modulus, salts, OPAY_LAYOUT_TEMPLATE);

async function run(inputs: OpayDebitCircuitInputs) {
  const { returnValue } = await new Noir(circuit).execute(inputs as unknown as InputMap);
  const v = (returnValue as string[]).map((x) => BigInt(x));
  return Object.fromEntries(OUTPUT_NAMES.map((n, i) => [n, v[i]!])) as Record<(typeof OUTPUT_NAMES)[number], bigint>;
}

/**
 * Re-cuts the tail to start at the block holding `abs` (a byte offset in the canonical body),
 * so a planted copy earlier in the email is inside what the circuit sees. Offsets shift too.
 */
function tailFrom(email: string, inputs: OpayDebitCircuitInputs, abs: number) {
  const body = new TextEncoder().encode(relaxedBody(parseMessage(email).body));
  const oldStart = body.length - inputs.tail_len;
  const start = Math.floor(abs / 64) * 64;
  const tail = body.slice(start);
  const shift = oldStart - start;
  return {
    inputs: {
      ...inputs,
      body_state: sha256Midstate(body.slice(0, start)),
      tail: [...tail, ...new Array(8192 - tail.length).fill(0)],
      tail_len: tail.length,
      name_at: inputs.name_at + shift,
      account_at: inputs.account_at + shift,
    },
    text: String.fromCharCode(...tail),
  };
}

beforeAll(async () => {
  await initHasher();
});

describe("Opay template literals", () => {
  it("are identical in the circuit and in TypeScript", () => {
    const src = readFileSync(join(root, "circuits/opay_debit/src/main.nr"), "utf8");
    const noir = (s: string) => JSON.stringify(s).slice(1, -1);
    for (const lit of [OPAY_NAME_ROW, OPAY_ACCOUNT_ROW, OPAY_ACCOUNT_TO_AMOUNT, OPAY_AMOUNT_TO_TXNO, OPAY_TXNO_TO_DATE, OPAY_DATE_END]) {
      expect(src).toContain(`[u8; ${lit.length}] = "${noir(lit)}"`);
    }
  });
  it("reads Opay's Lagos-time dates", () => {
    expect(parseOpayDate("Dec 24th, 2026 10:15:00")).toBe(Date.parse("2026-12-24T09:15:00Z") / 1000);
    expect(parseOpayDate("Jan 1st, 2027 00:30:00")).toBe(Date.parse("2026-12-31T23:30:00Z") / 1000);
    expect(() => parseOpayDate("2026-12-24 10:15:00")).toThrow(/format/);
  });
});

describe("opay_debit circuit (LayoutPay fixture: Opay's layout, a test key)", () => {
  it("proves a debit: amount, the recipient's digits and salted name, Opay's time, a hashed transaction number", async () => {
    const { inputs, facts } = build();
    expect(facts).toMatchObject({ amountKobo: 5_001_300n, kind: "debit", recipientLast4: "3456", recipientName: base.name, sessionId: base.transactionNo });
    const out = await run(inputs);
    expect(out.kind).toBe(1n);
    expect(out.amountKobo).toBe(5_001_300n);
    expect(out.recipientLast4).toBe(3456n);
    expect(out.recipientNameHash).toBe(commitments.name(base.name, salts.name));
    expect(out.sessionIdHash).toBe(commitments.sessionId(base.transactionNo));
    expect(out.timestamp).toBe(BigInt(Date.parse("2026-12-24T09:15:00Z") / 1000));
    expect(out.toHash).toBe(commitments.toAddress(base.to, salts.to));
    expect(out.dkimDomainHash).toBe(commitments.dkimDomain("layoutpay.test"));
    expect(out.fromDomainHash).toBe(commitments.fromDomain("layoutpay.test"));
    expect(out.accountLast4).toBe(0n);
    expect(out.reference).toBe(0n);
  }, 120_000);

  it("T3: an edited amount no longer matches the signed body hash", async () => {
    const tampered = eml().replace("<span>=E2=82=A650,013.00", "<span>=E2=82=A690,013.00");
    expect(() => buildOpayDebitInputs(tampered, modulus, salts, OPAY_LAYOUT_TEMPLATE)).toThrow(/signed body hash/);
    const { inputs } = build();
    const at = inputs.account_at + OPAY_ACCOUNT_ROW.length + 10 + OPAY_ACCOUNT_TO_AMOUNT.length;
    const tail = [...inputs.tail];
    tail[at] = "9".charCodeAt(0);
    await expect(run({ ...inputs, tail })).rejects.toThrow(/body does not match the signed body hash/);
  }, 120_000);

  it("T31: a copy of the rows planted before the real ones is out of the circuit's reach", () => {
    // The circuit reads at most 8,192 body bytes, ending at the body's end, and Opay's footer
    // alone is over 4,300 of them: a full copy of the rows before the real ones can't be in the
    // same window as the end of the body.
    const rows = opayRows({ ...base, name: "ADA B", bank: "GTB", account: "9999991111" });
    const a = { name: "ADA B", bank: "GTB", before: rows.slice(rows.indexOf(OPAY_ACCOUNT_ROW)), footerBytes: 4310 };
    const { facts } = build(a);
    expect(facts.recipientLast4).toBe("3456"); // the builder reads the real rows
    const body = relaxedBody(parseMessage(eml(a)).body);
    const fakeBlock = Math.floor(body.indexOf(OPAY_ACCOUNT_ROW) / 64) * 64;
    expect(body.length - fakeBlock).toBeGreaterThan(8192);
  });

  it("T31: the name must be the Name row right before the Bank and Account rows", async () => {
    const rows = opayRows({ ...base, name: "A FRIEND" });
    const a = { before: rows.slice(0, rows.indexOf("Bank: ")) + "x</span></em>\r\n" };
    const email = eml(a);
    const body = relaxedBody(parseMessage(email).body);
    const t = tailFrom(email, build(a).inputs, body.indexOf(OPAY_NAME_ROW) - 64);
    await expect(run({ ...t.inputs, name_at: t.text.indexOf(OPAY_NAME_ROW), name_len: 8 })).rejects.toThrow(/Name row is not where Opay puts it/);
  }, 120_000);

  it("rows that end too close to or too far from the end of the body are refused", () => {
    expect(() => build({ footerBytes: 3000 })).toThrow(/aren't where Opay puts them/);
    expect(() => build({ footerBytes: 6000 })).toThrow(/aren't where Opay puts them/);
  });

  it("a name the circuit can't read is refused (lowercase, too long)", async () => {
    expect(() => build({ name: "Ada Fictional" })).toThrow(/name/);
    expect(() => build({ name: "A".repeat(38) })).toThrow(/name/);
    const { inputs } = build();
    await expect(run({ ...inputs, name_len: inputs.name_len + 1 })).rejects.toThrow(/invalid recipient name character/);
  }, 120_000);

  it("only Opay's transfer subject is accepted (rule 5)", async () => {
    const other = eml().replace(/^Subject: .*$/m, "Subject: Welcome to LayoutPay");
    expect(() => buildOpayDebitInputs(other, modulus, salts, OPAY_LAYOUT_TEMPLATE)).toThrow();
  });

  it("T5: To: must be signed, exactly once", async () => {
    const unsignedTo = eml({ signedHeaders: "content-transfer-encoding:content-type:mime-version:subject:from:from:subject" });
    expect(() => buildOpayDebitInputs(unsignedTo, modulus, salts, OPAY_LAYOUT_TEMPLATE)).toThrow(/"to" is not a signed header/);
  });

  it("a different key fails the DKIM check (T1-T3)", async () => {
    const other = buildOpayDebitInputs(eml(), modulusFromKey(opayLayoutKey().publicKeyPem), salts, OPAY_LAYOUT_TEMPLATE);
    await expect(run(other.inputs)).rejects.toThrow();
  }, 120_000);

  it("a prover can't shift the tail off a block boundary", async () => {
    const { inputs } = build();
    await expect(run({ ...inputs, body_len: inputs.body_len + 1 })).rejects.toThrow();
  }, 120_000);

  it("T8: the timestamp is Opay's signed Transaction Date, not the unsigned Date header", async () => {
    const { inputs } = build({ date: "Dec 1st, 2026 09:00:00" });
    const out = await run(inputs);
    expect(out.timestamp).toBe(BigInt(Date.parse("2026-12-01T08:00:00Z") / 1000));
  }, 120_000);
});

// The owner's real Opay alert, only on a machine that has it (never in the repo or CI).
const real = join(homedir(), "nfa-private/opay/debit-1.eml");
describe.skipIf(!existsSync(real))("a real Opay debit alert (local only)", () => {
  it("builds inputs and the circuit accepts it", async () => {
    const opayKey = readFileSync(join(root, "fixtures/banks/opay-nigeria.com-nc2048.public.pem"), "utf8");
    const { inputs, facts } = buildOpayDebitInputs(readFileSync(real, "utf8"), modulusFromKey(opayKey), salts, OPAY_DEBIT);
    const out = await run(inputs);
    expect(out.kind).toBe(1n);
    expect(out.amountKobo).toBe(facts.amountKobo);
    expect(out.dkimDomainHash).toBe(commitments.dkimDomain("opay-nigeria.com"));
  }, 120_000);
});
