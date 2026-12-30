import { describe, expect, it } from "vitest";
import { checkReceipt, ReceiptUncheckedError } from "../src/receipt";
import { TESTNET } from "../src/network";

describe("checkReceipt input checks (no network)", () => {
  it("refuses bad circuit ids and sizes before calling the chain", async () => {
    const p = new Uint8Array(64);
    expect(await checkReceipt({ circuit: "../x", proof: p, publicInputs: new Uint8Array(32) })).toMatchObject({ ok: false, reason: "Unknown circuit." });
    expect(await checkReceipt({ circuit: "tb_credit", proof: new Uint8Array(0), publicInputs: new Uint8Array(32) })).toMatchObject({ ok: false });
    expect(await checkReceipt({ circuit: "tb_credit", proof: new Uint8Array(40_000), publicInputs: new Uint8Array(32) })).toMatchObject({ ok: false });
    expect(await checkReceipt({ circuit: "tb_credit", proof: p, publicInputs: new Uint8Array(33) })).toMatchObject({ ok: false });
    expect(await checkReceipt({ circuit: "tb_credit", proof: p, publicInputs: new Uint8Array(65 * 32) })).toMatchObject({ ok: false });
  });
});

describe("checkReceipt when Stellar is busy or down", () => {
  const receipt = { circuit: "tb_credit", proof: new Uint8Array(64), publicInputs: new Uint8Array(32) };
  const facts = { bank_id: "TESTBANK", kind: 0, amount_kobo: 100n, account_last4: 1234, recipient_last4: 0, timestamp: 1n, reference: Buffer.alloc(32), nullifier: Buffer.alloc(32), key_hash: Buffer.alloc(32), dkim_domain_hash: Buffer.alloc(32), from_domain_hash: Buffer.alloc(32) };
  const busy = { code: -32004, message: "preflight queue full; retry later" };
  const accepted = async () => ({ result: { isOk: () => true, unwrap: () => facts } });
  const yes = async () => ({ result: true });
  const check = (verify: () => Promise<unknown>, is_valid: () => Promise<unknown> = yes, is_nullifier_used: () => Promise<unknown> = yes) =>
    checkReceipt(receipt, TESTNET, { verifier: { verify, is_nullifier_used }, registry: { is_valid } } as never, 0);

  it("tries again, and a genuine proof is accepted", async () => {
    let calls = 0;
    expect(await check(async () => { if (++calls < 3) throw busy; return accepted(); })).toMatchObject({ ok: true, keyRegistered: true });
    expect(calls).toBe(3);
  });
  it("never calls a proof rejected, or a key unregistered, because of an outage", async () => {
    await expect(check(async () => { throw busy; })).rejects.toBeInstanceOf(ReceiptUncheckedError);
    await expect(check(async () => { throw new TypeError("fetch failed"); })).rejects.toBeInstanceOf(ReceiptUncheckedError);
    await expect(check(accepted, async () => { throw busy; })).rejects.toBeInstanceOf(ReceiptUncheckedError);
    await expect(check(accepted, yes, async () => { throw new Error("socket hang up"); })).rejects.toBeInstanceOf(ReceiptUncheckedError);
  });
  it("still reports the contract's own refusal as a rejection", async () => {
    expect(await check(async () => { throw new Error('Transaction simulation failed: "HostError: Error(WasmVm, InvalidAction)"'); })).toMatchObject({ ok: false, reason: expect.stringMatching(/rejected this proof/) });
  });
});
