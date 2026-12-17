import { describe, expect, it } from "vitest";
import { CCTP_TESTNET, cctpHookData, checkCctpForRecipient, depositForBurnArgs, fetchCctpAttestation, forwarderBytes32, mintAndForwardOp, parseCctpMessage } from "../src/cctp";

// A real Ethereum Sepolia -> Stellar testnet transfer (1 USDC), as submitted to CctpForwarder.mint_and_forward
// in Stellar testnet tx 091c77b415b7dbe6faf70bd4c7f05b01dfe1c88be3657f2e78a2180ce9f5cb39 (2026-12-11).
const REAL = "00000001000000000000001b730b823b18d9582abeb89688b0bc6cc1830697d4ed48593aa4f27b64d013545c0000000000000000000000008fe6b999dc680ccfdd5bf7eb0974218be2542daada6f9ee0786c812344d82817ef19b648b4af120f8bd10bf658e6b99eacff24b83de86ac50b47eaf2840fe23e48179551660fd1072fba6f445d4a6bd7af4ab93e000007d0000007d0000000010000000000000000000000001c7d4b196cb0c7b01d743fbc6116a902379c72383de86ac50b47eaf2840fe23e48179551660fd1072fba6f445d4a6bd7af4ab93e00000000000000000000000000000000000000000000000000000000000f4240000000000000000000000000826abf3b74c59b6aec8a0d4af07fe5fc81a0fe0f00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000384743513345464b4b4d4f5650585058494f534a59364647535a454646524452534d4758454b574c46325937464f365837325857324c584a44";
const RECIPIENT = "GCQ3EFKKMOVPXPXIOSJY6FGSZEFFRDRSMGXEKWLF2Y7FO6X72XW2LXJD";

describe("CCTP deposits (Circle CCTP V2 -> Stellar)", () => {
  it("decodes a real inbound transfer: Sepolia to Stellar, 1 USDC, minted via the forwarder", () => {
    const m = parseCctpMessage(REAL);
    expect(m.sourceDomain).toBe(0);
    expect(m.destinationDomain).toBe(27);
    expect(m.amount).toBe(1_000_000n);
    expect(m.mintRecipient).toBe(forwarderBytes32());
    expect(m.destinationCaller).toBe(forwarderBytes32());
    expect(m.forwardRecipient).toBe(RECIPIENT);
  });

  it("builds the same hook data Circle's forwarder accepted on-chain", () => {
    expect(REAL.endsWith(cctpHookData(RECIPIENT).slice(2))).toBe(true);
    expect(() => cctpHookData("not-an-address")).toThrow(/G, M or C/);
  });

  it("burn arguments always route through the forwarder (anything else strands the funds)", () => {
    const d = depositForBurnArgs("base-sepolia", 25_000_000n, RECIPIENT);
    expect(d.args[1]).toBe(27);
    expect(d.args[2]).toBe(forwarderBytes32());
    expect(d.args[4]).toBe(forwarderBytes32());
    expect(d.args[3]).toBe(CCTP_TESTNET.sources["base-sepolia"].usdc);
    expect(d.approve).toEqual({ token: CCTP_TESTNET.sources["base-sepolia"].usdc, spender: d.tokenMessenger, amount: 25_000_000n });
  });

  it("refuses to submit a transfer meant for someone else, or not bound for Stellar", () => {
    expect(checkCctpForRecipient(REAL, RECIPIENT).amount).toBe(1_000_000n);
    expect(() => checkCctpForRecipient(REAL, "GBNGF5U57EUMA47263FWWDTM2NGZYLF4EXSFXKUHGXL373SF4HC3YYVO")).toThrow(/not your wallet/);
    const otherDomain = REAL.slice(0, 16) + "00000006" + REAL.slice(24);
    expect(() => checkCctpForRecipient(otherDomain, RECIPIENT)).toThrow(/not Stellar/);
  });

  it("polls Circle's attestation service until the message is complete", async () => {
    const urls: string[] = [];
    let n = 0;
    const fetchImpl = (async (url: string) => {
      urls.push(url);
      n++;
      if (n === 1) return new Response("", { status: 404 });
      if (n === 2) return Response.json({ messages: [{ status: "pending_confirmations", message: "0x", attestation: "PENDING" }] });
      return Response.json({ messages: [{ status: "complete", message: "0x" + REAL, attestation: "0xabcd" }] });
    }) as unknown as typeof fetch;
    const r = await fetchCctpAttestation(0, "0xburn", { fetchImpl, pollMs: 1 });
    expect(r.attestation).toBe("0xabcd");
    expect(urls[0]).toBe("https://iris-api-sandbox.circle.com/v2/messages/0?transactionHash=0xburn");
    expect(n).toBe(3);
  });

  it("builds the mint_and_forward call for Circle's testnet forwarder", () => {
    const j = JSON.parse(JSON.stringify(mintAndForwardOp(REAL, "abcd"))) as { body: unknown };
    expect(JSON.stringify(j)).toContain("mint_and_forward");
    expect(JSON.stringify(j)).toContain(CCTP_TESTNET.forwarder);
  });
});
