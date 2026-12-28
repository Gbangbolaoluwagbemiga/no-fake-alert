import { describe, expect, it } from "vitest";
import { Address, Contract, Keypair, Operation, nativeToScVal, type xdr } from "@stellar/stellar-sdk";
import { TESTNET } from "@nofakealert/sdk";
import { ACCOUNT_WASM, checkHostFunction } from "../src/relayer";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const hostFn = (op: xdr.Operation) => (op as any).body.value.hostFunction as xdr.HostFunction;
const call = (contract: string, fn: string, args: xdr.ScVal[] = []) => hostFn(new Contract(contract).call(fn, ...args));
const deploy = (wasmHex: string) =>
  hostFn(Operation.createCustomContract({ address: new Address(Keypair.random().publicKey()), wasmHash: Buffer.from(wasmHex, "hex"), salt: Buffer.alloc(32) }));

describe("relayer allowlist (T22)", () => {
  it("sponsors escrow calls and extracts the deal id or caller", () => {
    const taker = Keypair.random().publicKey();
    expect(checkHostFunction(call(TESTNET.contracts.escrow, "take_ad", [nativeToScVal(0, { type: "u32" }), nativeToScVal(taker, { type: "address" })]), TESTNET))
      .toMatchObject({ ok: true, kind: "take_ad", caller: taker });
    expect(checkHostFunction(call(TESTNET.contracts.escrow, "release_with_proof", [nativeToScVal(7n, { type: "u64" })]), TESTNET))
      .toMatchObject({ ok: true, dealId: "7" });
  });
  it("sponsors only pledge and settle on the match fund, and reads the donor", () => {
    const donor = Keypair.random().publicKey();
    expect(checkHostFunction(call(TESTNET.contracts.matchFund, "pledge", [nativeToScVal(0, { type: "u32" }), nativeToScVal(donor, { type: "address" })]), TESTNET))
      .toMatchObject({ ok: true, kind: "pledge", caller: donor });
    expect(checkHostFunction(call(TESTNET.contracts.matchFund, "settle"), TESTNET).ok).toBe(true);
    for (const fn of ["create_campaign", "close", "top_up"]) expect(checkHostFunction(call(TESTNET.contracts.matchFund, fn), TESTNET).ok).toBe(false);
  });
  it("sponsors nfa-attest order calls, keyed by platform and by order for proof retries", () => {
    const platform = Keypair.random().publicKey();
    const id = Buffer.alloc(32, 0xab);
    const args = [nativeToScVal(platform, { type: "address" }), nativeToScVal(id, { type: "bytes" })];
    expect(checkHostFunction(call(TESTNET.contracts.attest, "open_order", args), TESTNET)).toMatchObject({ ok: true, kind: "open_order", caller: platform });
    expect(checkHostFunction(call(TESTNET.contracts.attest, "submit_proof", args), TESTNET))
      .toMatchObject({ ok: true, caller: platform, dealId: `attest:${platform}:${id.toString("hex")}` });
    expect(checkHostFunction(call(TESTNET.contracts.attest, "cancel_order", args), TESTNET).ok).toBe(true);
    // Reads are free anyway; anything else on attest is not sponsored.
    expect(checkHostFunction(call(TESTNET.contracts.attest, "totals"), TESTNET).ok).toBe(false);
  });
  it("refuses a direct USDC transfer (it would let anyone drain funds through sponsored fees)", () => {
    expect(checkHostFunction(call(TESTNET.contracts.usdc, "transfer"), TESTNET).ok).toBe(false);
  });
  it("refuses admin functions and unknown contracts", () => {
    expect(checkHostFunction(call(TESTNET.contracts.escrow, "set_config"), TESTNET).ok).toBe(false);
    expect(checkHostFunction(call(TESTNET.contracts.registry, "propose_key"), TESTNET).ok).toBe(false);
    expect(checkHostFunction(call("CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC", "transfer"), TESTNET).ok).toBe(false);
  });
  it("deploys only the audited passkey smart account WASM", () => {
    expect(checkHostFunction(deploy(ACCOUNT_WASM), TESTNET)).toMatchObject({ ok: true, kind: "deploy_smart_account" });
    expect(checkHostFunction(deploy("00".repeat(32)), TESTNET).ok).toBe(false);
  });
});

describe("CCTP claims stay off the general relayer", () => {
  it("refuses a raw mint_and_forward on /relayer: claims go through /cctp/claim, which checks the recipient first", () => {
    const v = checkHostFunction(call("CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ", "mint_and_forward"), TESTNET);
    expect(v.ok).toBe(false);
  });
});

describe("sponsorship fee cap (T22)", () => {
  it("is 2 XLM everywhere but testnet, where rent made one write cost hundreds of XLM", async () => {
    const { sponsoredFeeCap, MAX_FEE } = await import("../src/relayer");
    const { TESTNET } = await import("@nofakealert/sdk");
    expect(sponsoredFeeCap({ ...TESTNET, name: "mainnet" } as never)).toBe(BigInt(MAX_FEE));
    expect(sponsoredFeeCap(TESTNET)).toBe(15_000_000_000n);
  });
});

describe("relayer submission: only answer with a hash that landed", () => {
  it("bids the network's recent fee (x1.5), never the bare minimum, within a cap", async () => {
    const { inclusionFee, MIN_INCLUSION_FEE, MAX_INCLUSION_FEE } = await import("../src/relayer");
    expect(inclusionFee(undefined)).toBe(MIN_INCLUSION_FEE);
    expect(inclusionFee("100")).toBe(MIN_INCLUSION_FEE);
    expect(inclusionFee("4000")).toBe(6000);
    expect(inclusionFee("999999999")).toBe(MAX_INCLUSION_FEE);
  });
  it("sends a failed or expired transaction again, a bounded number of times (two people opening a deal at once)", async () => {
    const { sendAgain } = await import("../src/relayer");
    expect([1, 2, 3].map((n) => sendAgain("FAILED", n))).toEqual([true, true, false]);
    expect([1, 2].map((n) => sendAgain("EXPIRED", n))).toEqual([true, false]);
  });
  it("reports SUCCESS, FAILED, or EXPIRED once the timebound passed unseen", async () => {
    const { awaitOutcome } = await import("../src/relayer");
    let n = 0;
    expect(await awaitOutcome(async () => ({ status: ++n < 3 ? "NOT_FOUND" : "SUCCESS" }), 10_000, 1)).toBe("SUCCESS");
    expect(await awaitOutcome(async () => ({ status: "FAILED" }), 10_000, 1)).toBe("FAILED");
    let t = 0;
    expect(await awaitOutcome(async () => ({ status: "NOT_FOUND" }), 75_000, 1, () => (t += 20_000))).toBe("EXPIRED");
    // A flaky RPC read counts as "not seen yet", not as a failure.
    let m = 0;
    expect(await awaitOutcome(async () => { if (++m < 2) throw new Error("rpc down"); return { status: "SUCCESS" }; }, 10_000, 1)).toBe("SUCCESS");
  });
});
