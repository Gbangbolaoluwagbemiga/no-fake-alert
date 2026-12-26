import { describe, expect, it, vi } from "vitest";
import type { AdView } from "@nofakealert/sdk";
import { retireOldAds, type OldEscrow } from "../src/migrate";

const M = "GDESK";
const ad = (id: number, o: Partial<AdView> = {}) => ({ id, merchant: M, active: true, liquidity: 50n, bond_reserve: 20n, ...o }) as AdView;

function escrow(ads: AdView[], failOn?: number) {
  const calls: string[] = [];
  const act = (name: string) => async (id: number, amount?: bigint) => {
    if (id === failOn) throw new Error("rpc down");
    calls.push(`${name} ${id}${amount === undefined ? "" : ` ${amount}`}`);
    return "tx";
  };
  const old: OldEscrow = { ads: async () => ads, pause: act("pause"), withdrawLiquidity: act("liquidity"), withdrawReserve: act("reserve") };
  return { old, calls };
}

describe("retiring the desk's ads on a replaced escrow", () => {
  it("pauses first, then takes back liquidity and reserve", async () => {
    const { old, calls } = escrow([ad(1)]);
    expect(await retireOldAds(old, M, vi.fn())).toEqual([1]);
    expect(calls).toEqual(["pause 1", "liquidity 1 50", "reserve 1 20"]);
  });
  it("leaves other merchants' ads and already empty ads alone", async () => {
    const { old, calls } = escrow([ad(1, { merchant: "GOTHER" }), ad(2, { active: false, liquidity: 0n, bond_reserve: 0n })]);
    expect(await retireOldAds(old, M, vi.fn())).toEqual([]);
    expect(calls).toEqual([]);
  });
  it("empties a paused ad without pausing it again, and skips zero amounts", async () => {
    const { old, calls } = escrow([ad(1, { active: false, bond_reserve: 0n })]);
    await retireOldAds(old, M, vi.fn());
    expect(calls).toEqual(["liquidity 1 50"]);
  });
  it("carries on with the other ads when one fails", async () => {
    const { old, calls } = escrow([ad(1), ad(2)], 1);
    const log = vi.fn();
    expect(await retireOldAds(old, M, log)).toEqual([2]);
    expect(calls).toEqual(["pause 2", "liquidity 2 50", "reserve 2 20"]);
    expect(log).toHaveBeenCalledWith("couldn't retire an ad on the replaced escrow", { ad: 1, error: "rpc down" });
  });
});
