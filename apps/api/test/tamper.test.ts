import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TESTBANK_CREDIT } from "@nofakealert/bank-templates";
import { checkDkim } from "@nofakealert/teller";
import { loadOrCreateKey, signCreditAlert } from "@nofakealert/testbank";
import { tamperAmount } from "../src/app";
import { limiter } from "../src/ratelimit";

const pem = readFileSync(join(import.meta.dirname, "../../../fixtures/testbank/keys/nfa2026.public.pem"), "utf8");
const eml = signCreditAlert({ to: "desk@merchant.testbank.nfa", amountKobo: 5_019_000n, last4: "3456", senderName: "TESTBANK CUSTOMER", narration: "NFA-KKMMZG" }, loadOrCreateKey());

describe("TestBank demo", () => {
  it("a genuine alert passes the DKIM check", () => {
    expect(checkDkim(eml, TESTBANK_CREDIT, pem)).toEqual({ ok: true });
  });
  it("tamperAmount edits exactly one digit of the amount, and the signature breaks", () => {
    const forged = tamperAmount(eml);
    expect(forged).not.toBe(eml);
    expect(forged).toMatch(/NGN 50,197\.00/);
    expect(checkDkim(forged, TESTBANK_CREDIT, pem).ok).toBe(false);
  });
});

describe("rate limiter", () => {
  it("allows max per window then refuses with a retry time", () => {
    const l = limiter(2, 60_000);
    expect(l("a").ok).toBe(true);
    expect(l("a").ok).toBe(true);
    const third = l("a");
    expect(third.ok).toBe(false);
    expect(third.retryAfter).toBeGreaterThan(0);
    expect(l("b").ok).toBe(true);
  });
});
