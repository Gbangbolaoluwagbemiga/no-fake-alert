import { describe, expect, it } from "vitest";
import { decodeReference, formatAsset, formatDuration, formatNaira, humanError, nairaFor, parseAsset, stateName, UNIT } from "../src/index.js";

describe("format", () => {
  it("formats and parses 7-decimal assets", () => {
    expect(formatAsset(312_500_000n)).toBe("31.25");
    expect(formatAsset(10_000n * UNIT)).toBe("10,000.00");
    expect(parseAsset("31.25")).toBe(312_500_000n);
    expect(() => parseAsset("1.123456789")).toThrow();
    expect(() => parseAsset("abc")).toThrow();
  });
  it("formats naira from kobo", () => {
    expect(formatNaira(5_019_000n)).toBe("₦50,190.00");
    expect(formatNaira(5_001_300)).toBe("₦50,013.00");
    expect(nairaFor(312_500_000n, 160_000n)).toBe(5_000_000n);
  });
  it("decodes the packed reference the contract stores", () => {
    const b = new Uint8Array(32);
    b.set(new TextEncoder().encode("NFA-KKMMZG"), 1);
    expect(decodeReference(b)).toBe("NFA-KKMMZG");
    expect(decodeReference(new Uint8Array(32))).toBeNull();
  });
  it("formats durations", () => {
    expect(formatDuration(19)).toBe("19s");
    expect(formatDuration(125)).toBe("2m 05s");
    expect(formatDuration(7300)).toBe("2h 01m");
  });
});

describe("errors", () => {
  it("maps contract error codes to sentences", () => {
    expect(humanError(new Error("HostError: Error(Contract, #26)"))).toMatch(/exact naira amount/);
    expect(humanError(new Error("Error(Contract, #31)"))).toMatch(/already been used/);
    expect(humanError({ weird: true })).not.toBe("[object Object]");
  });
  it("names deal states", () => {
    expect(stateName(3)).toBe("Released");
  });
});
