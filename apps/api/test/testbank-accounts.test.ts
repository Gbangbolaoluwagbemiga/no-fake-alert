import { describe, expect, it } from "vitest";
import { FAUCET_KOBO, MAX_BALANCE_KOBO, testbankAccounts } from "../src/testbank-accounts";

const memKv = () => { const m = new Map<string, string>(); return { m, getKv: async (k: string) => m.get(k) ?? null, setKv: async (k: string, v: string) => { m.set(k, v); } }; };

describe("TestBank accounts", () => {
  it("opens an empty account and stores only a hash of its token", async () => {
    const kv = memKv();
    const { token, account } = await testbankAccounts(kv).open();
    expect(account.balanceKobo).toBe("0");
    expect(account.number).toMatch(/^30\d{8}$/);
    expect([...kv.m.keys()].some((k) => k.includes(token))).toBe(false);
  });

  it("refuses a transfer with no money, and sends nothing", async () => {
    const tb = testbankAccounts(memKv());
    const { token } = await tb.open();
    let delivered = false;
    await expect(tb.transfer(token, 5_001_300n, "deal 1", () => { delivered = true; })).rejects.toThrow(/Insufficient funds/);
    expect(delivered).toBe(false);
  });

  it("debits a transfer only after the alert was delivered", async () => {
    const tb = testbankAccounts(memKv());
    const { token } = await tb.open();
    await tb.faucet(token);
    await expect(tb.transfer(token, 100n, "x", () => { throw new Error("mail down"); })).rejects.toThrow("mail down");
    expect((await tb.get(token)).balanceKobo).toBe(FAUCET_KOBO.toString());
    const { account, result } = await tb.transfer(token, 5_001_300n, "deal 1", () => "alert-sent");
    expect(result).toBe("alert-sent");
    expect(account.balanceKobo).toBe((FAUCET_KOBO - 5_001_300n).toString());
    expect(account.txs[0]).toMatchObject({ kind: "transfer", amountKobo: "-5001300", memo: "deal 1" });
  });

  it("can't spend the same naira twice in parallel", async () => {
    const tb = testbankAccounts(memKv());
    const { token } = await tb.open();
    await tb.faucet(token); // ₦200,000
    const r = await Promise.allSettled([1, 2, 3].map(() => tb.transfer(token, 9_000_000n, "deal", () => "ok"))); // ₦90,000 each
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(2);
    expect((await tb.get(token)).balanceKobo).toBe((FAUCET_KOBO - 18_000_000n).toString());
  });

  it("tops up to the cap, then stops", async () => {
    const tb = testbankAccounts(memKv());
    const { token } = await tb.open();
    for (let i = 0; i < 5; i++) await tb.faucet(token);
    expect((await tb.get(token)).balanceKobo).toBe(MAX_BALANCE_KOBO.toString());
    await expect(tb.faucet(token)).rejects.toThrow(/already/);
  });

  it("rejects an unknown or malformed token", async () => {
    const tb = testbankAccounts(memKv());
    await expect(tb.get("nope")).rejects.toThrow(/Open a TestBank account/);
    await expect(tb.get("a".repeat(48))).rejects.toThrow(/doesn't exist/);
  });
});
