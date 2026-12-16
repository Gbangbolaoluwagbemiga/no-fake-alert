import { beforeAll, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TESTBANK_CREDIT } from "@nofakealert/bank-templates";
import { initHasher } from "@nofakealert/prover";
import { loadOrCreateKey, signCreditAlert } from "@nofakealert/testbank";
import { explainUnmatched, processAlert, type OpenDeal, type PipelineConfig, type Prover, type TellerChain } from "../src/pipeline";

const root = join(import.meta.dirname, "../../..");
const key = loadOrCreateKey();
const INBOX = "desk@merchant.example";
const base: PipelineConfig = {
  template: TESTBANK_CREDIT,
  circuitId: "tb_credit",
  circuit: { bytecode: "", abi: { parameters: [], return_type: null, error_types: {} } } as never,
  bankPublicKeyPem: readFileSync(join(root, "fixtures/testbank/keys/nfa2026.public.pem"), "utf8"),
  alertAddress: INBOX,
  salts: { to: 7n, name: 9n },
};
const now = Math.floor(Date.now() / 1000);
const deal = (o: Partial<OpenDeal> = {}): OpenDeal => ({ id: 9n, state: 0, nairaKobo: 5_019_000n, reference: "NFA-KKMMZG", createdAt: BigInt(now - 600), payBy: BigInt(now + 3000), ...o });
const prover: Prover = { prove: vi.fn(async () => ({ proof: new Uint8Array(4), publicInputs: new Uint8Array(32 * 14), witnessMs: 1, proveMs: 2 })) };
const alert = (amountKobo: bigint, narration = "NFA-KKMMZG", date?: Date) =>
  signCreditAlert({ to: INBOX, amountKobo, last4: "3456", senderName: "TEST BUYER", narration, ...(date ? { date } : {}) }, key);

function chain(open: OpenDeal | null, byRef: OpenDeal | null = null) {
  const releases: bigint[] = [];
  const c: TellerChain = {
    openDealForAmount: async (k) => (open && open.nairaKobo === k ? open : null),
    releaseWithProof: async (id) => { releases.push(id); return "ab".repeat(32); },
    dealByReference: async (r) => (byRef && byRef.reference === r ? byRef : null),
  };
  return { c, releases };
}

beforeAll(async () => { await initHasher(); });

describe("Teller anomalies (CLAUDE.md 4.4)", () => {
  it("partial payment: holds and says how much is still owed", async () => {
    const { c, releases } = chain(null, deal());
    const r = await processAlert(alert(4_519_000n), base, c, prover);
    expect(r.outcome).toBe("held");
    expect(r.dealId).toBe("9");
    expect(r.steps.at(-1)).toMatchObject({ step: "held", reason: expect.stringContaining("₦5,000.00 still owed") });
    expect(releases).toEqual([]);
  });

  it("overpayment: holds and names the excess", async () => {
    const { c } = chain(null, deal());
    const r = await processAlert(alert(5_119_000n), base, c, prover);
    expect(r.steps.at(-1)).toMatchObject({ step: "held", reason: expect.stringContaining("₦1,000.00 too much") });
  });

  it("payment for a settled deal: holds and asks for a refund", async () => {
    const { c } = chain(null, deal({ state: 3 }));
    const r = await processAlert(alert(5_019_000n), base, c, prover);
    expect(r.steps.at(-1)).toMatchObject({ step: "held", reason: expect.stringContaining("already settled") });
  });

  it("missing reference: holds as unrelated or truncated", async () => {
    const { c } = chain(null);
    const r = await processAlert(alert(4_000_000n, "school fees"), base, c, prover);
    expect(r.steps.at(-1)).toMatchObject({ step: "held", reason: expect.stringContaining("no NFA reference") });
  });

  it("late payment on a still-open deal: releases, with a note", async () => {
    const { c, releases } = chain(deal({ payBy: BigInt(now - 300) }));
    const r = await processAlert(alert(5_019_000n), base, c, prover);
    expect(r.outcome).toBe("released");
    expect(releases).toEqual([9n]);
    expect(r.steps.find((s) => s.step === "note")).toMatchObject({ text: expect.stringContaining("after the pay-by time") });
  });

  it("duplicate alert: the same email is reported before any proof is made", async () => {
    const seen = new Set<string>();
    const eml = alert(5_019_000n);
    const first = chain(deal());
    expect((await processAlert(eml, { ...base, seen }, first.c, prover)).outcome).toBe("released");
    const proofsBefore = (prover.prove as ReturnType<typeof vi.fn>).mock.calls.length;
    const again = await processAlert(eml, { ...base, seen }, chain(deal({ id: 10n })).c, prover);
    expect(again.outcome).toBe("rejected");
    expect(again.steps.at(-1)).toMatchObject({ reason: expect.stringContaining("duplicate") });
    expect((prover.prove as ReturnType<typeof vi.fn>).mock.calls.length).toBe(proofsBefore);
  });

  it("explains in plain words, never by echoing email text as instructions (T21)", () => {
    expect(explainUnmatched(100n, null, null)).toMatch(/^No open deal for exactly ₦1\.00/);
  });
});
