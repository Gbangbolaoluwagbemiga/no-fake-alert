import { describe, expect, it } from "vitest";
import { RECEIPT_LIMITS, TESTNET } from "@nofakealert/sdk";
import { ownBankCircuits, ownOrderBody, ownProofBody } from "../src/own-orders";

const ok = { bank: "GTBANK", naira: 100, emailHash: "ab".repeat(32), last4: 42 };

describe("own-bank orders", () => {
  it("accepts a supported bank with a bound inbox and a small amount", () => {
    expect(ownOrderBody.safeParse(ok).success).toBe(true);
    expect(ownBankCircuits(TESTNET).GTBANK).toBe("gtb_cred2");
    expect(ownOrderBody.safeParse({ ...ok, bank: "ZENITH" }).success).toBe(true);
    expect(ownBankCircuits(TESTNET).ZENITH).toBe("zenith_cr");
  });

  it("refuses unsupported banks, an unbound inbox (T30) and amounts outside ₦100–₦10,000", () => {
    for (const bad of [{ bank: "KUDA" }, { bank: "OPAY" }, { bank: "ACCESS" }, { emailHash: "0".repeat(64) }, { emailHash: "me@example.com" }, { naira: 99 }, { naira: 10_001 }, { naira: 100.5 }, { last4: 12345 }])
      expect(ownOrderBody.safeParse({ ...ok, ...bad }).success, JSON.stringify(bad)).toBe(false);
  });

  it("refuses anything that isn't a proof-sized base64 string, such as an email", () => {
    const proof = Buffer.alloc(100, 1).toString("base64");
    expect(ownProofBody.safeParse({ proof, publicInputs: proof }).success).toBe(true);
    expect(ownProofBody.safeParse({ proof: "From: bank@example.com\r\n\r\nhi", publicInputs: proof }).success).toBe(false);
    expect(ownProofBody.safeParse({ proof: Buffer.alloc(RECEIPT_LIMITS.proofBytes + 100).toString("base64"), publicInputs: proof }).success).toBe(false);
  });
});
