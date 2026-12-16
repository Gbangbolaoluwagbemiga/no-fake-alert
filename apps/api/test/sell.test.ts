import { describe, expect, it } from "vitest";
import { shouldPay, userInbox, type SellJob } from "../src/sell";

const job = (o: Partial<SellJob>): SellJob => ({ dealId: "1", steps: [{ at: 0, text: "x" }], outcome: "running", attempts: 1, ...o });

describe("sell desk", () => {
  it("derives the seller's demo inbox the same way the web app does", () => {
    const addr = "GCKXJ3VZJ7Y2L4M5N6P7Q8R9S2T3U4V5W6X7Y2Z3A4B5C6D7E8F9G2H3";
    expect(userInbox(addr)).toBe("gckxj3vzj7y2@user.testbank.nfa");
    // TestBank's alert endpoint and the circuit's To: window both cap addresses at 64 bytes.
    expect(userInbox(addr).length).toBeLessThanOrEqual(64);
  });

  it("pays a new deal once and never a paid one again", () => {
    expect(shouldPay(undefined, 0)).toBe(true);
    expect(shouldPay(job({ outcome: "running" }), 1e9)).toBe(false);
    expect(shouldPay(job({ outcome: "paid" }), 1e9)).toBe(false);
    expect(shouldPay(job({ outcome: "finalized" }), 1e9)).toBe(false);
  });

  it("retries a failed payment at most 3 times, a minute apart", () => {
    expect(shouldPay(job({ outcome: "failed", attempts: 1 }), 30_000)).toBe(false);
    expect(shouldPay(job({ outcome: "failed", attempts: 1 }), 61_000)).toBe(true);
    expect(shouldPay(job({ outcome: "failed", attempts: 3 }), 1e9)).toBe(false);
  });
});
