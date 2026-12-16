import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { dkimVerify } from "mailauth";
import { signCreditAlert, signDebitAlert, tamperAmount } from "../src/alert.js";
import { keyPaths, loadOrCreateKey } from "../src/keys.js";

const key = loadOrCreateKey();
const dnsRecord = readFileSync(keyPaths().dnsRecord, "utf8").trim();
const resolver = async (name: string, type: string) => {
  if (type === "TXT" && name === `${key.selector}._domainkey.alerts.testbank.nfa`) return [[dnsRecord]];
  throw Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" });
};

const alert = {
  to: "ade.merchant@example.com",
  amountKobo: 5_001_300n,
  last4: "3456",
  senderName: "ADEBAYO TUNDE",
  narration: "NFA-7F3K2Q",
  date: new Date("2026-12-15T17:00:00Z"),
};

async function verify(eml: string) {
  const res = await dkimVerify(Buffer.from(eml), { resolver });
  return res.results.map((r) => r.status.result);
}

describe("TESTBANK DKIM signing (checked by mailauth, an independent DKIM implementation)", () => {
  it("produces a signature that verifies", async () => {
    const eml = signCreditAlert(alert, key);
    expect(await verify(eml)).toEqual(["pass"]);
    expect(eml).toContain("Subject: TestBank Credit: NGN 50,013.00 to ****3456 from ADEBAYO TUNDE; narr: NFA-7F3K2Q");
    expect(eml).toContain("Date: Tue, 15 Dec 2026 18:00:00 +0100");
  });

  it("breaks when one digit of the amount is edited (T3)", async () => {
    const eml = signCreditAlert(alert, key).replace("NGN 50,013.00", "NGN 90,013.00");
    expect(await verify(eml)).toEqual(["fail"]);
  });

  it("tamperAmount edits exactly one amount digit and breaks credit and debit signatures (T3)", async () => {
    const credit = signCreditAlert(alert, key);
    const forged = tamperAmount(credit);
    expect(forged).not.toBe(credit);
    expect(forged.length).toBe(credit.length);
    expect(await verify(forged)).toEqual(["fail"]);
    const { eml: debit } = signDebitAlert({ to: "payer@example.com", amountKobo: 5_001_300n, last4: "2468", recipientLast4: "3456", recipientName: "NFA DEMO DESK", narration: "NFA-7F3K2Q" }, key);
    expect(await verify(debit)).toEqual(["pass"]);
    expect(await verify(tamperAmount(debit))).toEqual(["fail"]);
  });

  it("breaks when the recipient is changed (T30)", async () => {
    const eml = signCreditAlert(alert, key).replace("To: ade.merchant@example.com", "To: attacker@example.com");
    expect(await verify(eml)).toEqual(["fail"]);
  });

  it("rejects names and narrations the template can't parse", () => {
    expect(() => signCreditAlert({ ...alert, senderName: "ade; drop" }, key)).toThrow();
    expect(() => signCreditAlert({ ...alert, narration: "a\r\nBcc: x" }, key)).toThrow();
  });
});
