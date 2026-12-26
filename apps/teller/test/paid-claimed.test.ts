import { describe, expect, it, vi } from "vitest";
import { dealScanner, pickPaidClaimed, type DealSummary } from "../src/chain";

const M = "GMERCHANT";
const d = (id: number, o: Partial<DealSummary> = {}): DealSummary => ({ id: BigInt(id), ad_id: 3, merchant: M, state: 0, paid_claimed_at: 0n, terms: { auto_flag_after: 180n }, ...o });

describe("auto-flag inputs (T25, T53)", () => {
  it("watches only this merchant's PaidClaimed deals on this Teller's own ads", () => {
    const deals = [
      d(1, { state: 1, paid_claimed_at: 100n }),
      d(2, { state: 1, ad_id: 9 }),              // another ad: its Teller key isn't ours
      d(3, { state: 1, merchant: "GOTHER" }),    // another merchant
      d(4, { state: 0 }), d(5, { state: 2 }), d(6, { state: 3 }),
    ];
    expect(pickPaidClaimed(deals, M, [3])).toEqual([{ id: 1n, flagAt: 280n }]);
  });
  it("times each flag from the deal's own terms, not the escrow's current config (D-046)", () => {
    const deals = [d(1, { state: 1, paid_claimed_at: 100n }), d(2, { state: 1, paid_claimed_at: 100n, terms: { auto_flag_after: 600n } })];
    expect(pickPaidClaimed(deals, M, [3]).map((x) => x.flagAt)).toEqual([280n, 700n]);
  });
  it("re-reads only deals that can still change", async () => {
    const states: Record<number, number> = { 0: 3, 1: 1, 2: 0 };
    const read = vi.fn(async (id: number) => d(id, { state: states[id] }));
    const scan = dealScanner(async () => 3, read);
    expect((await scan()).map((x) => x.id)).toEqual([0n, 1n, 2n]);
    read.mockClear();
    await scan();
    expect(read.mock.calls.map((c) => c[0])).toEqual([1, 2]);
  });
  it("covers only the newest window of deals", async () => {
    const read = vi.fn(async (id: number) => d(id));
    await dealScanner(async () => 10, read, 4)();
    expect(read.mock.calls.map((c) => c[0])).toEqual([6, 7, 8, 9]);
  });
});
