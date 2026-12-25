import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TESTBANK_CREDIT } from "@nofakealert/bank-templates";
import { initHasher } from "@nofakealert/prover";
import { loadOrCreateKey, signCreditAlert } from "@nofakealert/testbank";
import { Teller } from "../src/teller";
import type { PipelineConfig, TellerChain } from "../src/pipeline";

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

  it("T53: flags a deal whose only matching credit Teller held because a platform order wanted the same amount", async () => {
    // The attack: a deal and a platform order share ₦X. The payer pays once, then proves their own
    // debit alert on the deal. Teller holds the credit (it can't tell which one was paid), so the
    // deal must still be flagged; otherwise finalize_default pays the payer for the same naira.
    await initHasher();
    const root = join(import.meta.dirname, "../../..");
    const inbox = "desk@merchant.example";
    const cfg: PipelineConfig = {
      template: TESTBANK_CREDIT, circuitId: "tb_credit",
      circuit: { bytecode: "", abi: { parameters: [], return_type: null, error_types: {} } } as never,
      bankPublicKeyPem: readFileSync(join(root, "fixtures/testbank/keys/nfa2026.public.pem"), "utf8"),
      alertAddress: inbox, salts: { to: 7n, name: 9n },
    };
    const created = BigInt(Math.floor(Date.now() / 1000) - 60);
    const flags: bigint[] = [];
    const chain: TellerChain & { flagNotReceived: (id: bigint) => Promise<string> } = {
      openDealForAmount: async (kobo) => ({ id: 4n, state: 2, nairaKobo: kobo, reference: null, createdAt: created }),
      openOrderForAmount: async (kobo) => ({ platform: "GPLATFORMAEXAMPLE", orderId: "ab".repeat(32), amountKobo: kobo, reference: null, createdAt: created, expiresAt: created + 3600n }),
      submitOrderProof: vi.fn(async () => "22".repeat(32)),
      releaseWithProof: vi.fn(async () => "11".repeat(32)),
      flagNotReceived: async (id) => { flags.push(id); return "flag-tx"; },
    };
    const prove = vi.fn();
    const t = new Teller(cfg, chain, { prove } as never);
    const job = t.submit(signCreditAlert({ to: inbox, amountKobo: 5_099_500n, last4: "3456", senderName: "TEST BUYER", narration: "NFA-EHQMN9" }, loadOrCreateKey()));
    await vi.waitFor(() => expect(t.job(job)?.steps.at(-1)).toMatchObject({ step: "held", reason: expect.stringMatching(/both deal #4 and an order/) }));
    expect(prove).not.toHaveBeenCalled();
    expect(await t.autoFlagOnce([{ id: 4n, paidClaimedAt: created }], 180, created + 181n)).toEqual(["4"]);
    expect(flags).toEqual([4n]);
  });
  it("T53/T19: flags a deal whose credit was matched but held for a name mismatch", async () => {
    const { t, flags } = teller();
    t.jobs.set("j", { id: "j", receivedAt: 0, outcome: "held", dealId: "7", tx: null, steps: [{ step: "matched", at: 0, dealId: "7" }, { step: "held", at: 1, reason: "name mismatch" }] });
    expect(await t.autoFlagOnce([{ id: 7n, paidClaimedAt: 1000n }], 180, 5000n)).toEqual(["7"]);
    expect(flags).toEqual([7n]);
  });
  it("never flags a deal whose matched credit is still being proven", async () => {
    const { t, flags } = teller();
    t.jobs.set("j", { id: "j", receivedAt: 0, outcome: "held", dealId: "7", tx: null, steps: [{ step: "matched", at: 0, dealId: "7" }] });
    expect(await t.autoFlagOnce([{ id: 7n, paidClaimedAt: 1000n }], 180, 5000n)).toEqual([]);
    expect(flags).toEqual([]);
  });
  it("never flags a deal whose matched credit failed to submit: the payer did pay", async () => {
    const { t, flags } = teller();
    t.jobs.set("j", { id: "j", receivedAt: 0, outcome: "failed", dealId: "7", tx: null, steps: [{ step: "matched", at: 0, dealId: "7" }, { step: "failed", at: 1, reason: "rpc" }] });
    expect(await t.autoFlagOnce([{ id: 7n, paidClaimedAt: 1000n }], 180, 5000n)).toEqual([]);
    expect(flags).toEqual([]);
  });
});
