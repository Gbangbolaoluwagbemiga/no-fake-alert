import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { keyPaths, loadOrCreateKey, signCreditAlert, signDebitAlert, tamperAmount } from "@nofakealert/testbank";
import { analyzeEml, bodyTextForDetection } from "../src/analyze";

const key = loadOrCreateKey();
const keys = { "nfa2026._domainkey.alerts.testbank.nfa": readFileSync(keyPaths().publicKey, "utf8") };
const credit = signCreditAlert({ to: "merchant@example.com", amountKobo: 5_001_300n, last4: "3456", senderName: "ADA OKAFOR", narration: "NFA-7F3K2Q", date: new Date("2026-12-15T17:00:00Z") }, key);
const fail = (r: ReturnType<typeof analyzeEml>, check: string | RegExp) => r.findings.some((f) => f.level === "fail" && (typeof check === "string" ? f.check === check : check.test(f.check + " " + f.detail)));

describe("nfa template test", () => {
  it("passes a genuine TestBank credit alert: header-only proof, ToAddress binding, 2048-bit key", () => {
    const r = analyzeEml(credit, keys);
    expect(r.supported).toBe(true);
    expect(r.proofPath).toBe("header-only");
    expect(r.binding.toAddress).toBe(true);
    expect(r.chosen).toMatchObject({ domain: "alerts.testbank.nfa", selector: "nfa2026", keyBits: 2048, headerSignature: "valid", covers: { from: true, subject: true, date: true, to: true } });
    expect(r.subjectHas).toMatchObject({ amount: true, kind: "credit", maskedAccount: true, reference: true });
    expect(r.knownTemplate).toEqual({ bankId: "TESTBANK", kind: "credit" });
  });
  it("recognises the debit template and the session ID", () => {
    const { eml } = signDebitAlert({ to: "payer@example.com", amountKobo: 5_001_300n, last4: "2468", recipientLast4: "3456", recipientName: "NFA DEMO DESK", narration: "NFA-7F3K2Q" }, key);
    const r = analyzeEml(eml, keys);
    expect(r.supported).toBe(true);
    expect(r.knownTemplate).toEqual({ bankId: "TESTBANK", kind: "debit" });
  });
  it("T3: an edited amount fails the local signature check", () => {
    const r = analyzeEml(tamperAmount(credit), keys);
    expect(r.chosen?.headerSignature).toBe("invalid");
    expect(r.supported).toBe(false);
  });
  it("T4: an l= body-length tag is rejected", () => {
    const r = analyzeEml(credit.replace("DKIM-Signature: v=1;", "DKIM-Signature: v=1; l=10;"), keys);
    expect(fail(r, /l=10/)).toBe(true);
    expect(r.supported).toBe(false);
  });
  it("T5: duplicate Subject headers are rejected", () => {
    const r = analyzeEml(credit.replace("\r\nSubject:", "\r\nSubject: TestBank Credit: NGN 1.00\r\nSubject:"), keys);
    expect(r.duplicates).toContain("subject");
    expect(r.supported).toBe(false);
  });
  it("T27: a shared email-service signature is never the one used", () => {
    const r = analyzeEml(credit.replace(/d=alerts\.testbank\.nfa/, "d=amazonses.com"), keys);
    expect(r.signatures[0]?.sharedProvider).toBe(true);
    expect(r.chosen).toBeNull();
    expect(r.supported).toBe(false);
  });
  it("T30: without To: in h= there's no ToAddress binding", () => {
    const r = analyzeEml(credit.replace(/h=([^;]*?)to:?/i, (_m, a: string) => `h=${a}`), keys);
    expect(r.binding.toAddress).toBe(false);
  });
  it("reports an unknown key size instead of guessing when no key is given", () => {
    const r = analyzeEml(credit);
    expect(r.chosen?.keyBits).toBeNull();
    expect(r.chosen?.headerSignature).toBe("no key");
    expect(r.findings.find((f) => f.check === "key size")?.level).toBe("warn");
  });
  it("finds whole-naira amounts in a quoted-printable HTML table body (a common Nigerian bank layout)", () => {
    // Fictional values. Soft line breaks, =3D and &nbsp; are how such bodies arrive.
    const body = '<td class=3D"x">Amount</td><td>:</td><td colspan=3D"2">\r\n NGN&nbsp;1=\r\n2345</td><td>******1234</td>';
    const text = bodyTextForDetection(body, "quoted-printable");
    expect(text).toContain("NGN 12345");
    const r = analyzeEml(credit.replace(/\r\n\r\n[\s\S]*$/, "\r\n\r\n" + body).replace(/\r\nSubject:/, "\r\nContent-Transfer-Encoding: quoted-printable\r\nSubject:"), keys);
    expect(r.bodyHas.amount).toBe(true);
    expect(r.bodyHas.maskedAccount).toBe(true);
    // The edited body no longer matches bh=, so it is never offered a body proof.
    expect(r.proofPath).not.toBe("body");
  });
  it("doesn't count a bare 'N' followed by digits in body prose as an amount", () => {
    expect(bodyTextForDetection("Plot N 5 Ikoyi", null)).toBe("Plot N 5 Ikoyi");
    const r = analyzeEml(credit.replace(/\r\n\r\n[\s\S]*$/, "\r\n\r\nPlot N 5 Ikoyi"), keys);
    expect(r.bodyHas.amount).toBe(false);
  });
});
