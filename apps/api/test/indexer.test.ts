import { afterEach, describe, expect, it, vi } from "vitest";
import { rpc } from "@stellar/stellar-sdk";
import { TESTNET } from "@nofakealert/sdk";
import { startIndexer } from "../src/indexer";
import { openStore } from "../src/store";

afterEach(() => vi.restoreAllMocks());

describe("indexer: nothing is skipped when work on a batch fails", () => {
  it("moves the cursor only after the batch's webhooks are saved, and reads the batch again if that fails", async () => {
    const store = await openStore();
    await store.save([], "c0");
    const asked: Array<string | undefined> = [];
    vi.spyOn(rpc.Server.prototype, "getEvents").mockImplementation((async (r: { cursor?: string }) => {
      asked.push(r.cursor);
      return { events: r.cursor === "c0" ? [{}] : [], cursor: "c1", latestLedger: 5 };
    }) as never);
    const saved: string[] = [];
    let fail = true;
    vi.spyOn(store, "save").mockImplementation(async (_e, c) => { saved.push(c); });
    vi.spyOn(store, "cursor").mockImplementation(async () => saved.at(-1) ?? "c0");
    const decoded: number[] = [];
    const ix = startIndexer(TESTNET, store, () => {}, 5, undefined, async (events) => {
      expect(saved).toEqual([]); // the cursor hasn't moved yet
      decoded.push(events.length);
      if (fail) { fail = false; throw new Error("database is down"); }
    }, () => ({ id: "e1" }) as never);
    await vi.waitFor(() => expect(asked).toContain("c1"));
    ix.stop();
    expect(decoded).toEqual([1, 1]);
    expect(asked.slice(0, 3)).toEqual(["c0", "c0", "c1"]);
  });
});
