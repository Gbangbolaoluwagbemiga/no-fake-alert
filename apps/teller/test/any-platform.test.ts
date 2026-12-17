import { beforeAll, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TESTBANK_CREDIT } from "@nofakealert/bank-templates";
import { initHasher } from "@nofakealert/prover";
import { loadOrCreateKey, signCreditAlert } from "@nofakealert/testbank";
import { processAlert, type OpenOrder, type PipelineConfig, type Prover, type TellerChain } from "../src/pipeline";
import { jobNotification } from "../src/chat";

/**
 * Any-platform mode: one merchant's Teller proves payments for its orders on every platform
 * that uses nfa-attest, through the same deterministic pipeline as escrow deals.
 */
const root = join(import.meta.dirname, "../../..");
const key = loadOrCreateKey();
const INBOX = "desk@merchant.example";
const cfg: PipelineConfig = {
  template: TESTBANK_CREDIT,
  circuitId: "tb_credit",
  circuit: { bytecode: "", abi: { parameters: [], return_type: null, error_types: {} } } as never,
  bankPublicKeyPem: readFileSync(join(root, "fixtures/testbank/keys/nfa2026.public.pem"), "utf8"),
  alertAddress: INBOX,
  salts: { to: 7n, name: 9n },
};
const created = BigInt(Math.floor(Date.now() / 1000) - 60);
const PLATFORM = "GPLATFORMAEXAMPLE";
const ORDER_ID = "ab".repeat(32);
const prover: Prover = { prove: vi.fn(async () => ({ proof: new Uint8Array(4), publicInputs: new Uint8Array(32 * 14), witnessMs: 1, proveMs: 2 })) };

function chainWith(o: { deals?: Record<string, bigint>; orders?: Record<string, Partial<OpenOrder>> }) {
  const releases: bigint[] = [];
  const submitted: Array<{ platform: string; orderId: string }> = [];
  const chain: TellerChain = {
    openDealForAmount: async (kobo) => {
      const id = o.deals?.[kobo.toString()];
      return id === undefined ? null : { id, state: 0, nairaKobo: kobo, reference: null, createdAt: created };
    },
    releaseWithProof: async (id) => { releases.push(id); return "11".repeat(32); },
    openOrderForAmount: async (kobo) => {
      const x = o.orders?.[kobo.toString()];
      return x ? { platform: PLATFORM, orderId: ORDER_ID, amountKobo: kobo, reference: null, createdAt: created, expiresAt: created + 3600n, ...x } : null;
    },
    submitOrderProof: async (platform, orderId) => { submitted.push({ platform, orderId }); return "22".repeat(32); },
  };
  return { chain, releases, submitted };
}

const alert = (o: Partial<{ amountKobo: bigint; narration: string; date: Date }> = {}) =>
  signCreditAlert({ to: INBOX, amountKobo: o.amountKobo ?? 5_099_500n, last4: "3456", senderName: "TEST BUYER", narration: o.narration ?? "NFA-EHQMN9", ...(o.date ? { date: o.date } : {}) }, key);

beforeAll(async () => { await initHasher(); });

describe("Teller any-platform mode (nfa-attest)", () => {
  it("proves an alert for the platform order reserved for its exact amount", async () => {
    const { chain, submitted, releases } = chainWith({ orders: { "5099500": { reference: "NFA-EHQMN9" } } });
    const r = await processAlert(alert(), cfg, chain, prover);
    expect(r.outcome).toBe("verified");
    expect(r.order).toEqual({ platform: PLATFORM, orderId: ORDER_ID });
    expect(r.dealId).toBeNull();
    expect(submitted).toEqual([{ platform: PLATFORM, orderId: ORDER_ID }]);
    expect(releases).toEqual([]);
    expect(r.steps.map((s) => s.step)).toEqual(["received", "dkim", "parsed", "matched_order", "proving", "proved", "submitted"]);
    expect(jobNotification({ ...r, id: "j", receivedAt: 0 }, (h) => h)).toMatch(/platform can release/);
  });

  it("T3: a forged alert is rejected before any order is looked up or proven", async () => {
    const { chain, submitted } = chainWith({ orders: { "5099500": {} } });
    const r = await processAlert(alert().replace("NGN 50,995.00", "NGN 59,995.00"), cfg, chain, prover);
    expect(r.outcome).toBe("rejected");
    expect(submitted).toEqual([]);
  });

  it("holds when the narration names another reference, or the alert predates the order", async () => {
    const a = chainWith({ orders: { "5099500": { reference: "NFA-AAAAAA" } } });
    expect((await processAlert(alert(), cfg, a.chain, prover)).outcome).toBe("held");
    const b = chainWith({ orders: { "5099500": {} } });
    expect((await processAlert(alert({ date: new Date(Date.now() - 3_600_000) }), cfg, b.chain, prover)).outcome).toBe("held");
    expect([...a.submitted, ...b.submitted]).toEqual([]);
  });

  it("holds an alert that matches both an escrow deal and a platform order, instead of guessing", async () => {
    const { chain, submitted, releases } = chainWith({ deals: { "5099500": 4n }, orders: { "5099500": {} } });
    const r = await processAlert(alert(), cfg, chain, prover);
    expect(r.outcome).toBe("held");
    expect(r.steps.at(-1)).toMatchObject({ reason: expect.stringMatching(/both deal #4 and an order/) });
    expect(submitted).toEqual([]);
    expect(releases).toEqual([]);
  });

  it("an escrow deal still releases as before when no platform order wants the amount", async () => {
    const { chain, releases, submitted } = chainWith({ deals: { "5099500": 4n } });
    expect((await processAlert(alert(), cfg, chain, prover)).outcome).toBe("released");
    expect(releases).toEqual([4n]);
    expect(submitted).toEqual([]);
  });
});
