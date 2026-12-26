import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { maxUniqueOffset, watchDeal, type DealView } from "../src";
import { proveAlert } from "../src/prove";

const root = join(import.meta.dirname, "../../..");

describe("watchDeal", () => {
  it("reports each state change once and stops by itself when the deal settles", async () => {
    const states = [0, 0, 1, 1, 3];
    let i = 0;
    const seen: number[] = [];
    await new Promise<void>((done) => {
      watchDeal(7n, (d) => { seen.push(d.state); if (d.state === 3) setTimeout(done, 30); }, {
        intervalMs: 1,
        read: async () => ({ id: 7n, state: states[Math.min(i++, states.length - 1)] } as DealView),
      });
    });
    expect(seen).toEqual([0, 1, 3]);
    expect(i).toBe(states.length);
  });

  it("can be stopped, and survives a failed read", async () => {
    let calls = 0;
    const errors: unknown[] = [];
    const stop = watchDeal(1n, () => {}, { intervalMs: 1, read: async () => { calls++; if (calls === 1) throw new Error("rpc"); return { id: 1n, state: 0 } as DealView; }, onError: (e) => errors.push(e) });
    await new Promise((r) => setTimeout(r, 40));
    stop();
    const after = calls;
    await new Promise((r) => setTimeout(r, 40));
    expect(errors).toHaveLength(1);
    expect(calls).toBe(after);
  });
});

const hasCircuit = (() => { try { readFileSync(join(root, "circuits/target/testbank_credit.json")); return true; } catch { return false; } })();
const hasBb = (() => { try { execFileSync("bb", ["--version"], { stdio: "ignore" }); return true; } catch { return false; } })();

describe.skipIf(!hasCircuit || !hasBb)("proveAlert (Node)", () => {
  it("proves a TestBank alert locally; the outputs carry the amount and reference, not the email", async () => {
    const eml = readFileSync(join(root, "fixtures/testbank/credit-50013.eml"), "utf8");
    const r = await proveAlert(eml, {
      circuit: join(root, "circuits/target/testbank_credit.json"),
      bankKeyPem: join(root, "fixtures/testbank/keys/nfa2026.public.pem"),
      toSalt: 1n,
    });
    expect(r.publicInputs.length).toBe(14 * 32);
    expect(r.outputs.amountKobo).toBe(r.facts.amountKobo);
    expect(r.outputs.kind).toBe(0n);
    const text = new TextDecoder("latin1").decode(r.publicInputs);
    expect(text).not.toContain("TestBank");
    expect(text).not.toContain(r.facts.toAddress);
  }, 120_000);
});

describe("maxUniqueOffset (mirrors nfa-escrow's unique_amount)", () => {
  it("is 2% of the price, held between ₦99 and ₦999", () => {
    expect(maxUniqueOffset(160_000n)).toBe(9_900n); // 1 USDC at ₦1,600
    expect(maxUniqueOffset(1_600_000n)).toBe(32_000n); // ₦16,000 -> ₦320
    expect(maxUniqueOffset(5_000_000n)).toBe(99_900n); // ₦50,000 -> capped
  });
});
