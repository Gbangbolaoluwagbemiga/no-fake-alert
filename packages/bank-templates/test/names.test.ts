import { describe, expect, it } from "vitest";
import { compareNames, normalizeName } from "../src/names";

describe("KYC name match (T19)", () => {
  it("normalises order, case, accents, punctuation and initials", () => {
    expect(normalizeName("Adébayo,  tunde M.")).toBe("ADEBAYO TUNDE");
    expect(normalizeName("TUNDE ADEBAYO")).toBe("ADEBAYO TUNDE");
  });
  it("matches the same person however the bank prints the name", () => {
    expect(compareNames("ADEBAYO TUNDE", "Tunde Adebayo")).toBe("match");
    expect(compareNames("ADEBAYO TUNDE", "Tunde Michael Adebayo")).toBe("partial"); // middle name dropped
  });
  it("flags a different account holder, without false matches on one shared token", () => {
    expect(compareNames("CHIOMA OKAFOR", "Tunde Adebayo")).toBe("mismatch");
    expect(compareNames("ADEBAYO", "Tunde Adebayo")).toBe("mismatch"); // one token is too weak
    expect(compareNames("ADEBAYO KEMI", "Tunde Adebayo")).toBe("mismatch");
    // A repeated token doesn't stand in for a missing one, and a name printed twice still matches.
    expect(compareNames("ADEBAYO ADEBAYO", "Tunde Adebayo")).toBe("mismatch");
    expect(compareNames("ADEBAYO TUNDE TUNDE", "Tunde Adebayo")).toBe("match");
    expect(compareNames("", "Tunde Adebayo")).toBe("mismatch");
  });
});
