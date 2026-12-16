import { describe, expect, it } from "vitest";
import { decodeReference, failingContract, TESTNET, formatAsset, formatDuration, formatNaira, humanError, nairaFor, parseAsset, stateName, UNIT } from "../src/index.js";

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
  it("reads the code against the contract that was called, since every contract numbers from 1", () => {
    // Real simulation text from testnet: rule() on a closed dispute.
    expect(humanError("HostError: Error(Contract, #5)", "arbitration")).toMatch(/already closed/);
    expect(humanError("HostError: Error(Contract, #5)", TESTNET.contracts.arbitration)).toMatch(/already closed/);
    expect(humanError("HostError: Error(Contract, #5)")).toMatch(/ad doesn't exist/);
    expect(humanError("Error(Contract, #3)", "registry")).toMatch(/timelock/);
    expect(humanError("Error(Contract, #42)", "arbitration")).toBe("Contract error #42.");
    expect(humanError("Error(Contract, #8)", TESTNET.contracts.matchFund)).toMatch(/already been matched/);
    expect(humanError("Error(Contract, #108)", "matchFund")).toMatch(/Wrong recipient/);
  });
  it("blames the innermost failing contract when diagnostic events are present", () => {
    // An arbiter ruling paying its fee to an address without a USDC trustline (seen on testnet):
    // the token fails first; RPC prints the log newest first, so the root cause is listed last.
    const log = [
      `0: [Diagnostic Event] contract:${TESTNET.contracts.arbitration}, topics:[error, Error(Contract, #13)], data:"escalating error"`,
      `1: [Diagnostic Event] contract:${TESTNET.contracts.escrow}, topics:[error, Error(Contract, #13)], data:"escalating error"`,
      `2: [Diagnostic Event] contract:${TESTNET.contracts.usdc}, topics:[error, Error(Contract, #13)], data:"trustline entry is missing for account"`,
    ].join("\n");
    expect(failingContract(log)).toEqual({ kind: "token", code: 13 });
    expect(humanError(new Error(log), "arbitration")).toMatch(/no USDC trustline/);
  });
  it("names deal states", () => {
    expect(stateName(3)).toBe("Released");
  });
});
