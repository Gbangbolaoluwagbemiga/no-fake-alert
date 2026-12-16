import { describe, expect, it } from "vitest";
import { retrying, serial } from "../src/serial";

describe("per-account submission queue", () => {
  it("runs one account's submissions one at a time, other accounts in parallel", async () => {
    const log: string[] = [];
    const job = (acct: string, name: string, ms: number) => serial(acct, async () => {
      log.push(`start ${name}`);
      await new Promise((r) => setTimeout(r, ms));
      log.push(`end ${name}`);
      return name;
    });
    const res = await Promise.all([job("A", "a1", 30), job("A", "a2", 1), job("B", "b1", 5)]);
    expect(res).toEqual(["a1", "a2", "b1"]);
    expect(log.indexOf("end a1")).toBeLessThan(log.indexOf("start a2"));
    expect(log.indexOf("start b1")).toBeLessThan(log.indexOf("end a1"));
  });
  it("a failed submission doesn't block the next one", async () => {
    await expect(serial("C", async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect(await serial("C", async () => 7)).toBe(7);
  });
  it("retries only transient failures", async () => {
    let n = 0;
    expect(await retrying(async () => { if (++n < 3) throw new Error("TRY_AGAIN_LATER"); return n; }, 3, 1)).toBe(3);
    let m = 0;
    await expect(retrying(async () => { m++; throw new Error("insufficient balance"); }, 3, 1)).rejects.toThrow("insufficient");
    expect(m).toBe(1);
  });
});
