import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { dkimSignatures, parseMessage } from "@nofakealert/prover/browser";
import { keyPaths, loadOrCreateKey, signCreditAlert, signDebitAlert, tamperAmount } from "@nofakealert/testbank";
import { analyzeEml, bodyTextForDetection, keyRecordName, type TemplateReport } from "../src/analyze";

const key = loadOrCreateKey();
const keys = { "nfa2026._domainkey.alerts.testbank.nfa": readFileSync(keyPaths().publicKey, "utf8") };
const credit = signCreditAlert({ to: "merchant@example.com", amountKobo: 5_001_300n, last4: "3456", senderName: "ADA OKAFOR", narration: "NFA-7F3K2Q", date: new Date("2026-12-15T17:00:00Z") }, key);
const fail = (r: TemplateReport, check: string | RegExp) => r.findings.some((f) => f.level === "fail" && (typeof check === "string" ? f.check === check : check.test(f.check + " " + f.detail)));

describe("nfa template test", () => {
  it("passes a genuine TestBank credit alert: header-only proof, ToAddress binding, 2048-bit key", async () => {
    const r = await analyzeEml(credit, keys);
    expect(r.supported).toBe(true);
    expect(r.proofPath).toBe("header-only");
    expect(r.binding.toAddress).toBe(true);
    expect(r.chosen).toMatchObject({ domain: "alerts.testbank.nfa", selector: "nfa2026", keyBits: 2048, headerSignature: "valid", covers: { from: true, subject: true, date: true, to: true } });
    expect(r.subjectHas).toMatchObject({ amount: true, kind: "credit", maskedAccount: true, reference: true });
    expect(r.knownTemplate).toEqual({ bankId: "TESTBANK", kind: "credit" });
  });
  it("recognises the debit template and the session ID", async () => {
    const { eml } = signDebitAlert({ to: "payer@example.com", amountKobo: 5_001_300n, last4: "2468", recipientLast4: "3456", recipientName: "NFA DEMO DESK", narration: "NFA-7F3K2Q" }, key);
    const r = await analyzeEml(eml, keys);
    expect(r.supported).toBe(true);
    expect(r.knownTemplate).toEqual({ bankId: "TESTBANK", kind: "debit" });
  });
  it("T3: an edited amount fails the local signature check", async () => {
    const r = await analyzeEml(tamperAmount(credit), keys);
    expect(r.chosen?.headerSignature).toBe("invalid");
    expect(r.supported).toBe(false);
  });
  it("T4: an l= body-length tag is rejected", async () => {
    const r = await analyzeEml(credit.replace("DKIM-Signature: v=1;", "DKIM-Signature: v=1; l=10;"), keys);
    expect(fail(r, /l=10/)).toBe(true);
    expect(r.supported).toBe(false);
  });
  it("T5: duplicate Subject headers are rejected", async () => {
    const r = await analyzeEml(credit.replace("\r\nSubject:", "\r\nSubject: TestBank Credit: NGN 1.00\r\nSubject:"), keys);
    expect(r.duplicates).toContain("subject");
    expect(r.supported).toBe(false);
  });
  it("T27: a shared email-service signature is never the one used", async () => {
    const r = await analyzeEml(credit.replace(/d=alerts\.testbank\.nfa/, "d=amazonses.com"), keys);
    expect(r.signatures[0]?.sharedProvider).toBe(true);
    expect(r.chosen).toBeNull();
    expect(r.supported).toBe(false);
  });
  it("T30: without To: in h= there's no ToAddress binding", async () => {
    const r = await analyzeEml(credit.replace(/h=([^;]*?)to:?/i, (_m, a: string) => `h=${a}`), keys);
    expect(r.binding.toAddress).toBe(false);
  });
  it("reports an unknown key size instead of guessing when no key is given", async () => {
    const r = await analyzeEml(credit);
    expect(r.chosen?.keyBits).toBeNull();
    expect(r.chosen?.headerSignature).toBe("no key");
    expect(r.findings.find((f) => f.check === "key size")?.level).toBe("warn");
  });
  it("finds whole-naira amounts in a quoted-printable HTML table body (a common Nigerian bank layout)", async () => {
    // Fictional values. Soft line breaks, =3D and &nbsp; are how such bodies arrive.
    const body = '<td class=3D"x">Amount</td><td>:</td><td colspan=3D"2">\r\n NGN&nbsp;1=\r\n2345</td><td>******1234</td>';
    const text = bodyTextForDetection(body, "quoted-printable");
    expect(text).toContain("NGN 12345");
    const r = await analyzeEml(credit.replace(/\r\n\r\n[\s\S]*$/, "\r\n\r\n" + body).replace(/\r\nSubject:/, "\r\nContent-Transfer-Encoding: quoted-printable\r\nSubject:"), keys);
    expect(r.bodyHas.amount).toBe(true);
    expect(r.bodyHas.account).toBe(true);
    // The edited body no longer matches bh=, so it is never offered a body proof.
    expect(r.proofPath).not.toBe("body");
  });
  it("accepts an Opay-layout alert: unsigned Date header, full account number, UTF-8 naira sign", async () => {
    const eml = readFileSync(join(import.meta.dirname, "../../../fixtures/testbank/layoutpay/debit-50013.eml"), "utf8");
    const pem = readFileSync(join(import.meta.dirname, "../../../fixtures/testbank/layoutpay/layoutpay-test-key.public.pem"), "utf8");
    const sig = dkimSignatures(parseMessage(eml))[0]!;
    const r = await analyzeEml(eml, { [keyRecordName(sig)]: pem });
    expect(r.chosen).toMatchObject({ domain: "layoutpay.test", headerSignature: "valid", bodyHash: "valid", covers: { date: false } });
    expect(r.bodyHas).toMatchObject({ amount: true, account: true, date: true });
    expect(r).toMatchObject({ proofPath: "body", binding: { bodyAccount: true }, supported: true });
    // With the body edited, nothing signed shows the time or the account any more.
    expect((await analyzeEml(eml.replace("50,013.00", "90,013.00"), { [keyRecordName(sig)]: pem })).supported).toBe(false);
  });
  it("doesn't count a bare 'N' followed by digits in body prose as an amount", async () => {
    expect(bodyTextForDetection("Plot N 5 Ikoyi", null)).toBe("Plot N 5 Ikoyi");
    const r = await analyzeEml(credit.replace(/\r\n\r\n[\s\S]*$/, "\r\n\r\nPlot N 5 Ikoyi"), keys);
    expect(r.bodyHas.amount).toBe(false);
  });
});
