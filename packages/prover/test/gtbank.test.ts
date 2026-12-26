import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { Noir, type CompiledCircuit, type InputMap } from "@noir-lang/noir_js";
import { GTBANK_AMOUNT_ROW, GTBANK_CREDIT, GTBANK_CREDIT_SENTENCE, GTBANK_CREDIT_TO_ACCOUNT, GTBANK_SENTENCE_TO_ACCOUNT, parseGtbankCreditBody } from "@nofakealert/bank-templates";
import { createHash } from "node:crypto";
import {
  bodyHeaderInputs, buildBodyCreditInputs, commitments, dkimSignatures, parseMessage, signedHeaderString, initHasher, modulusFromKey, OUTPUT_NAMES, sha256FromState, sha256Midstate, SHA256_IV,
  type BodyCreditCircuitInputs,
} from "../src/index";
import { LAYOUT_TEMPLATE, layoutKey, signLayoutAlert, type LayoutAlert } from "@nofakealert/testbank";

const root = join(import.meta.dirname, "../../..");
const circuit = JSON.parse(readFileSync(join(root, "circuits/target/gtbank_credit.json"), "utf8")) as CompiledCircuit;
const key = layoutKey();
const modulus = modulusFromKey(key.publicKeyPem);
const to = "merchant@example.com";
const base: LayoutAlert = { to, amountNaira: "50013", last4: "3456" };

async function run(inputs: BodyCreditCircuitInputs) {
  const { returnValue } = await new Noir(circuit).execute(inputs as unknown as InputMap);
  const v = (returnValue as string[]).map((x) => BigInt(x));
  return Object.fromEntries(OUTPUT_NAMES.map((n, i) => [n, v[i]!])) as Record<(typeof OUTPUT_NAMES)[number], bigint>;
}
/** Header inputs of any signed LayoutBank email, without the builder's body checks. */
function buildHeaderOnly(eml: string) {
  const msg = parseMessage(eml);
  const sig = dkimSignatures(msg)[0]!;
  const { text, lines } = signedHeaderString(msg, sig);
  return bodyHeaderInputs(text, lines, LAYOUT_TEMPLATE, modulus, sig.tags.get("b") ?? "").inputs;
}
const build = (a: Partial<LayoutAlert> = {}, salt = 7n) => buildBodyCreditInputs(signLayoutAlert({ ...base, ...a }, key.privateKeyPem), LAYOUT_TEMPLATE, modulus, { to: salt });

beforeAll(async () => {
  await initHasher();
});

describe("SHA-256 midstate (body proofs)", () => {
  it("finishing from a midstate equals node:crypto's SHA-256", () => {
    const data = new TextEncoder().encode("x".repeat(64 * 5 + 37));
    const state = sha256Midstate(data.slice(0, 128));
    expect(Buffer.from(sha256FromState(state, data.slice(128), data.length))).toEqual(createHash("sha256").update(data).digest());
    expect(Buffer.from(sha256FromState(SHA256_IV, data, data.length))).toEqual(createHash("sha256").update(data).digest());
  });
  it("refuses a prefix that isn't whole blocks", () => {
    expect(() => sha256Midstate(new Uint8Array(65))).toThrow(/whole 64-byte blocks/);
  });
});

describe("GTBank template literals", () => {
  it("are identical in the circuit and in TypeScript", () => {
    const src = readFileSync(join(root, "circuits/gtbank_credit/src/main.nr"), "utf8");
    const noir = (s: string) => JSON.stringify(s).slice(1, -1).replace(/\\r/g, "\\r");
    expect(src).toContain(`[u8; ${GTBANK_CREDIT_SENTENCE.length}] = "${noir(GTBANK_CREDIT_SENTENCE)}"`);
    expect(src).toContain(`[u8; ${GTBANK_SENTENCE_TO_ACCOUNT.length}] = "${noir(GTBANK_SENTENCE_TO_ACCOUNT)}"`);
    expect(src).toContain(`[u8; ${GTBANK_AMOUNT_ROW.length}] = "${noir(GTBANK_AMOUNT_ROW)}"`);
  });
});

describe("gtbank_credit circuit (LayoutBank fixture: GTBank's layout, a test key)", () => {
  it("proves a credit alert: whole-naira amount, account digits, kind, Date, salted To:", async () => {
    const { inputs, facts } = build();
    expect(facts).toMatchObject({ amountKobo: 5_001_300n, last4: "3456", kind: "credit", toAddress: to });
    const out = await run(inputs);
    expect(out.amountKobo).toBe(5_001_300n);
    expect(out.accountLast4).toBe(3456n);
    expect(out.kind).toBe(0n);
    expect(out.dkimDomainHash).toBe(commitments.dkimDomain("layoutbank.test"));
    expect(out.fromDomainHash).toBe(commitments.fromDomain("layoutbank.test"));
    expect(out.reference).toBe(0n);
    expect(out.timestamp).toBe(BigInt(Date.parse("2026-12-24T16:45:50Z") / 1000));
    expect(out.toHash).toBe(commitments.toAddress(to, 7n));
  }, 120_000);

  it("T3: an edited amount in the body no longer matches the signed body hash", async () => {
    const eml = signLayoutAlert(base, key.privateKeyPem).replace("NGN&nbsp;50013", "NGN&nbsp;90013");
    expect(() => buildBodyCreditInputs(eml, LAYOUT_TEMPLATE, modulus, { to: 7n })).toThrow(/signed body hash/);
    // Forced past the builder's check, the circuit refuses it too.
    const { inputs } = build();
    const at = inputs.amount_at + GTBANK_AMOUNT_ROW.length;
    const tail = [...inputs.tail];
    tail[at] = "9".charCodeAt(0);
    await expect(run({ ...inputs, tail })).rejects.toThrow(/body does not match the signed body hash/);
  }, 120_000);

  it("accepts the alert wherever GTBank's mailer breaks the fixed sentence (D-045)", async () => {
    for (const wrapAt of [57, 60, 30]) {
      const { inputs, facts } = build({ wrapAt });
      expect(inputs.wrap_at).toBe(wrapAt);
      expect(facts).toMatchObject({ amountKobo: 5_001_300n, last4: "3456" });
      expect((await run(inputs)).amountKobo).toBe(5_001_300n);
    }
    expect(() => build({ wrapAt: 60, kindWord: "DEBIT" })).toThrow(/not a LAYOUTBANK credit alert/);
    // A prover can't misreport where the break is.
    await expect(run({ ...build({ wrapAt: 60 }).inputs, wrap_at: 57 })).rejects.toThrow(/CREDIT sentence/);
  }, 120_000);

  it("a second Amount row planted in the narration is refused", async () => {
    const planted = { description: "PAY\r\n Amount\r\n </td>" };
    expect(() => build(planted)).toThrow(/exactly once/);
    // Forced past the builder: point the circuit at the bank's real row; the planted label
    // is still in the hashed tail, so the uniqueness check fails.
    const real = build();
    const eml = signLayoutAlert({ ...base, ...planted }, key.privateKeyPem);
    const body = eml.slice(eml.indexOf("\r\n\r\n") + 4);
    const bytes = new TextEncoder().encode(body);
    const creditAt = body.indexOf(GTBANK_CREDIT_TO_ACCOUNT);
    const tailStart = Math.floor(creditAt / 64) * 64;
    const tail = bytes.slice(tailStart);
    const forced: BodyCreditCircuitInputs = {
      ...real.inputs,
      ...buildHeaderOnly(eml),
      body_state: sha256Midstate(bytes.slice(0, tailStart)),
      body_len: bytes.length,
      tail: [...tail, ...new Array(GTBANK_CREDIT.maxBodyTail! - tail.length).fill(0)],
      tail_len: tail.length,
      credit_at: creditAt - tailStart,
      amount_at: body.indexOf(GTBANK_AMOUNT_ROW) - tailStart,
    };
    await expect(run(forced)).rejects.toThrow(/Amount row must appear exactly once/);
  }, 120_000);

  it("a CREDIT sentence late in the body (where sender text could sit) is refused", async () => {
    expect(() => build({ preamblePad: 2400 })).toThrow(/later in the body/);
    const { inputs } = build();
    // Claim the body is longer than it is: the hash padding binds the length, so this fails too.
    await expect(run({ ...inputs, body_len: inputs.body_len + 2048 })).rejects.toThrow();
  }, 120_000);

  it("a debit alert isn't a credit proof", async () => {
    expect(() => build({ kindWord: "DEBIT" })).toThrow(/not a LAYOUTBANK credit alert/);
  });

  it("kobo amounts are refused (GTBank shows whole naira; unique amounts are whole naira)", () => {
    expect(() => build({ amountNaira: "50013.50" })).toThrow(/whole naira/);
  });

  it("T30: To: must be in the signed headers", async () => {
    const eml = signLayoutAlert({ ...base, signedHeaders: "from:subject:message-id:content-transfer-encoding:date:mime-version:content-type" }, key.privateKeyPem);
    expect(() => buildBodyCreditInputs(eml, LAYOUT_TEMPLATE, modulus, { to: 7n })).toThrow(/"to" is not a signed header/);
  });

  it("a different key fails the DKIM check (T1-T3)", async () => {
    const other = modulusFromKey(layoutKey().publicKeyPem);
    const { inputs } = buildBodyCreditInputs(signLayoutAlert(base, key.privateKeyPem), LAYOUT_TEMPLATE, other, { to: 7n });
    await expect(run(inputs)).rejects.toThrow();
  }, 120_000);

  it("a prover can't shift the tail off a block boundary", async () => {
    const { inputs } = build();
    await expect(run({ ...inputs, body_len: inputs.body_len + 1 })).rejects.toThrow();
  }, 120_000);
});

// The owner's real GTBank alerts, if present on this machine (both line breaks seen so far). Never in CI, never committed:
// the email stays in ~/nfa-private and this test prints nothing from it.
const reals = ["gtbank-credit.eml", "gtbank-credit-208.eml"].map((f) => join(homedir(), "nfa-private", f)).filter((f) => existsSync(f));
const realKey = join(homedir(), "nfa-private/gtbank-mail4.pem");
describe.skipIf(reals.length === 0 || !existsSync(realKey))("real GTBank alert (local only)", () => {
  it.each(reals.map((f, i) => [i + 1, f] as const))("builds inputs and the circuit accepts alert %i", async (_n, real) => {
    const { inputs, facts } = buildBodyCreditInputs(readFileSync(real, "utf8"), GTBANK_CREDIT, modulusFromKey(readFileSync(realKey, "utf8")), { to: 1n });
    const out = await run(inputs);
    expect(out.amountKobo).toBe(facts.amountKobo);
    expect(out.kind).toBe(0n);
    expect(out.timestamp).toBeGreaterThan(0n);
  }, 180_000);
});
