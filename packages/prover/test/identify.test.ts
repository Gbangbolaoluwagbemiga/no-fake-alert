import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { decodeEncodedWords, identifyAlert } from "../src/index";

const fixture = (p: string) => readFileSync(join(import.meta.dirname, "../../../fixtures/testbank", p), "utf8");
const SUPPORTED = ["alerts.testbank.nfa", "layoutpay.test", "layoutbank.test"];
/** An email service's own signature on top of the bank's, as Opay's real alerts carry. */
const SERVICE = "DKIM-Signature: v=1; a=rsa-sha256; c=relaxed/relaxed; s=x; d=env.etransmail.com; h=From:Subject; bh=AAAA; b=AAAA\r\n";

describe("identifyAlert", () => {
  it("reads an Opay-layout transfer as a debit, with its encoded subject readable", () => {
    const a = identifyAlert(fixture("layoutpay/debit-50013.eml"), SUPPORTED);
    expect(a).toMatchObject({ domain: "layoutpay.test", kind: "debit", subject: "Transfer Successful" });
  });

  it("reads a GTBank-layout alert's kind from its body", () => {
    expect(identifyAlert(fixture("layoutbank/credit-50013.eml"), SUPPORTED)).toMatchObject({ domain: "layoutbank.test", kind: "credit" });
  });

  it("picks the bank's signature when an email service signed first", () => {
    expect(identifyAlert(SERVICE + fixture("layoutpay/debit-50013.eml"), SUPPORTED).domain).toBe("layoutpay.test");
  });

  it("names the signer of an unsupported email, and never treats a shared provider as a bank (T27)", () => {
    const only = (d: string) => `DKIM-Signature: v=1; s=x; d=${d}; h=From; bh=A; b=A\r\nSubject: Credit alert\r\n\r\nhi`;
    expect(identifyAlert(only("otherbank.example"), SUPPORTED).domain).toBe("otherbank.example");
    const both = `${only("otherbank.example").split("\r\n")[0]}\r\n${only("amazonses.com")}`;
    expect(identifyAlert(both, ["amazonses.com"]).domain).toBe("otherbank.example");
  });

  it("handles unsigned and unreadable text without throwing", () => {
    expect(identifyAlert("Subject: Credit alert\r\n\r\nhi", SUPPORTED)).toMatchObject({ domain: null, kind: "credit" });
    expect(identifyAlert("not an email", SUPPORTED)).toMatchObject({ domain: null, kind: null });
  });
});

describe("decodeEncodedWords", () => {
  it("decodes base64 and quoted words, joins split ones and leaves the rest alone", () => {
    expect(decodeEncodedWords("=?UTF-8?B?T1BheQ==?= <no-reply@example.com>")).toBe("OPay <no-reply@example.com>");
    expect(decodeEncodedWords("=?utf-8?q?Paid_=E2=82=A65?= =?utf-8?q?00?=")).toBe("Paid ₦500");
    expect(decodeEncodedWords("=?no-such-charset?B?T1BheQ==?=")).toBe("=?no-such-charset?B?T1BheQ==?=");
    expect(decodeEncodedWords("Plain subject")).toBe("Plain subject");
  });
});
