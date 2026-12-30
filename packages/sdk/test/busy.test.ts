import { readEach } from "../src/busy";
import { describe, expect, it } from "vitest";
import { isRpcBusy, retryReads, whileBusy } from "../src/busy";

const BUSY = { code: -32004, message: "preflight queue full; retry later" };

describe("a busy public RPC", () => {
  it("recognises the refusal, thrown as an object or wrapped in an Error", () => {
    expect(isRpcBusy(BUSY)).toBe(true);
    expect(isRpcBusy(new Error(BUSY.message))).toBe(true);
    expect(isRpcBusy(new Error("Error(Contract, #3)"))).toBe(false);
    expect(isRpcBusy(undefined)).toBe(false);
  });
  it("tries again until it answers, but gives up on any other error at once", async () => {
    let n = 0;
    expect(await whileBusy(async () => { if (++n < 3) throw BUSY; return "ok"; }, 5, 1)).toBe("ok");
    let m = 0;
    await expect(whileBusy(async () => { m++; throw new Error("Error(Contract, #3)"); }, 5, 1)).rejects.toThrow("#3");
    expect(m).toBe(1);
    let k = 0;
    await expect(whileBusy(async () => { k++; throw BUSY; }, 3, 1)).rejects.toBe(BUSY);
    expect(k).toBe(3);
  });
  it("wraps a reader's methods, including ones that call each other", async () => {
    let n = 0;
    const r = retryReads({ async count() { return 2; }, async all() { if (++n < 2) throw BUSY; return Array(await this.count()).fill("x"); } });
    expect(await r.all()).toEqual(["x", "x"]);
  });
});

describe("reading a long list", () => {
  it("asks for a few at a time and keeps the order", async () => {
    let now = 0, most = 0;
    const out = await readEach(Array.from({ length: 50 }, (_, i) => i), async (i) => { most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, (i % 3) + 1)); now--; return i * 2; });
    expect(out).toEqual(Array.from({ length: 50 }, (_, i) => i * 2));
    expect(most).toBe(8);
  });
});
