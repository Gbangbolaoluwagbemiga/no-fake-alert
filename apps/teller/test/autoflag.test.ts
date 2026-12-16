import { describe, expect, it, vi } from "vitest";
import { Teller } from "../src/teller";

function teller() {
  const flags: bigint[] = [];
  const chain = {
    openDealForAmount: vi.fn(async () => null),
    releaseWithProof: vi.fn(async () => "tx"),
    flagNotReceived: vi.fn(async (id: bigint) => { flags.push(id); return "flag-tx"; }),
  };
  const t = new Teller({} as never, chain, { prove: vi.fn() } as never);
  return { t, flags };
}

describe("Teller auto-flag (T25)", () => {
  it("flags a PaidClaimed deal once auto_flag_after has passed with no credit", async () => {
    const { t, flags } = teller();
    expect(await t.autoFlagOnce([{ id: 7n, paidClaimedAt: 1000n }], 180, 1181n)).toEqual(["7"]);
    expect(flags).toEqual([7n]);
    expect(t.metrics.flags).toBe(1);
  });
  it("waits until the window has passed", async () => {
    const { t, flags } = teller();
    expect(await t.autoFlagOnce([{ id: 7n, paidClaimedAt: 1000n }], 180, 1100n)).toEqual([]);
    expect(flags).toEqual([]);
  });
  it("flags each deal only once", async () => {
    const { t, flags } = teller();
    await t.autoFlagOnce([{ id: 7n, paidClaimedAt: 1000n }], 180, 2000n);
    await t.autoFlagOnce([{ id: 7n, paidClaimedAt: 1000n }], 180, 2100n);
    expect(flags).toEqual([7n]);
  });
  it("never flags a deal whose credit Teller has already matched or released", async () => {
    const { t, flags } = teller();
    t.jobs.set("j", { id: "j", receivedAt: 0, outcome: "released", dealId: "7", tx: "x", steps: [] });
    expect(await t.autoFlagOnce([{ id: 7n, paidClaimedAt: 1000n }], 180, 5000n)).toEqual([]);
    expect(flags).toEqual([]);
  });
});
