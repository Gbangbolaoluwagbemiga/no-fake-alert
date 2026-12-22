import { describe, expect, it } from "vitest";
import { isFeeOverflow } from "../src/feebump";

describe("fee-bump fallback", () => {
  it("recognises only the SDK's uint32 fee refusal", () => {
    expect(isFeeOverflow(new Error("Total fee (baseFee * operations + resourceFee) exceeds the maximum uint32 value (4294967295). Got 4837129523."))).toBe(true);
    expect(isFeeOverflow(new Error("Error(Contract, #110)"))).toBe(false);
    expect(isFeeOverflow("tx_bad_seq")).toBe(false);
  });
});
