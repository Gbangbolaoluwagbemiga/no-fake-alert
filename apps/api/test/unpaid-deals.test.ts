import { describe, expect, it } from "vitest";
import { openStore } from "../src/store";
import { MAX_UNPAID_DEALS, unpaidDealLimit } from "../src/unpaid-deals";

const BUYER = "GBUYER";
function setup(opts: { indexed?: boolean } = {}) {
  const deals = new Map<string, { state: number; payer: string }>();
  const seen: Array<{ dealId: string; at: number }> = [];
  const limit = unpaidDealLimit({ openedBy: async () => seen, deal: async (id) => deals.get(id)! });
  const open = (payer = BUYER) => limit.run(BUYER, async () => {
    const dealId = String(deals.size);
    deals.set(dealId, { state: 0, payer });
    if (opts.indexed) seen.unshift({ dealId, at: Date.now() });
    return { dealId };
  });
  return { deals, open };
}

describe("T55: unpaid deals can't tie up a merchant's liquidity", () => {
  it("T55: refuses a buyer's next deal while the most allowed are unpaid, even before they are indexed", async () => {
    for (const indexed of [false, true]) {
      const { open } = setup({ indexed });
      for (let i = 0; i < MAX_UNPAID_DEALS; i++) expect(await open()).not.toBeNull();
      expect(await open()).toBeNull();
    }
  });
  it("T55: frees a place when a deal is paid, claimed or refunded", async () => {
    for (const state of [1, 3, 4]) {
      const { deals, open } = setup();
      for (let i = 0; i < MAX_UNPAID_DEALS; i++) await open();
      deals.get("0")!.state = state;
      expect(await open()).not.toBeNull();
      expect(await open()).toBeNull();
    }
  });
  it("T55: parallel requests can't slip past the limit", async () => {
    const { deals, open } = setup();
    await Promise.all(Array.from({ length: 10 }, () => open()));
    expect(deals.size).toBeLessThanOrEqual(MAX_UNPAID_DEALS);
  });
  it("T55: never counts sell deals, where the taker locks their own funds", async () => {
    const { open } = setup();
    for (let i = 0; i < MAX_UNPAID_DEALS + 2; i++) expect(await open("GMERCHANT")).not.toBeNull();
  });
  it("T55: a failed submission frees its place", async () => {
    const limit = unpaidDealLimit({ openedBy: async () => [], deal: async () => ({ state: 0, payer: BUYER }) });
    for (let i = 0; i < 5; i++) await expect(limit.run(BUYER, async () => { throw new Error("network"); })).rejects.toThrow("network");
    expect(await limit.run(BUYER, async () => ({ dealId: "1" }))).not.toBeNull();
  });
  it("T55: finds a buyer's own deals in the event store", async () => {
    const store = await openStore();
    const ev = (id: string, payer: string) => ({ id, ledger: Number(id), tx: "t", contract: "escrow" as const, topic: "deal_opened", dealId: id, value: { payer }, at: new Date().toISOString() });
    await store.save([ev("1", BUYER), ev("2", "GOTHER"), ev("3", BUYER)], "c");
    expect((await store.events({ topic: "deal_opened", payer: BUYER })).map((e) => e.dealId)).toEqual(["3", "1"]);
  });
});
