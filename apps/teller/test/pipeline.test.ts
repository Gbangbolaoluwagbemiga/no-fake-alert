import { beforeAll, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TESTBANK_CREDIT } from "@nofakealert/bank-templates";
import { initHasher } from "@nofakealert/prover";
import { loadOrCreateKey, signCreditAlert } from "@nofakealert/testbank";
import { processAlert, type PipelineConfig, type Prover, type TellerChain } from "../src/pipeline";
import { Teller, type Job } from "../src/teller";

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
const prover: Prover = { prove: vi.fn(async () => ({ proof: new Uint8Array(4), publicInputs: new Uint8Array(32 * 14), witnessMs: 1, proveMs: 2 })) };

function chainWith(deals: Record<string, { id: bigint; reference: string | null; payer?: string }>) {
  const releases: bigint[] = [];
  const chain: TellerChain = {
    openDealForAmount: async (kobo) => {
      const d = deals[kobo.toString()];
      return d ? { id: d.id, state: 0, nairaKobo: kobo, reference: d.reference, createdAt: created, ...(d.payer ? { payer: d.payer } : {}) } : null;
    },
    releaseWithProof: async (id) => { releases.push(id); return "ab".repeat(32); },
  };
  return { chain, releases };
}

const alert = (o: Partial<{ to: string; amountKobo: bigint; narration: string; date: Date }> = {}) =>
  signCreditAlert({ to: o.to ?? INBOX, amountKobo: o.amountKobo ?? 5_019_000n, last4: "3456", senderName: "TEST BUYER", narration: o.narration ?? "NFA-KKMMZG", ...(o.date ? { date: o.date } : {}) }, key);

beforeAll(async () => { await initHasher(); });

describe("Teller pipeline", () => {
  it("releases the deal reserved for the alert's exact amount", async () => {
    const { chain, releases } = chainWith({ "5019000": { id: 4n, reference: "NFA-KKMMZG" } });
    const r = await processAlert(alert(), cfg, chain, prover);
    expect(r.outcome).toBe("released");
    expect(r.dealId).toBe("4");
    expect(releases).toEqual([4n]);
    expect(r.steps.map((s) => s.step)).toEqual(["received", "dkim", "parsed", "matched", "proving", "proved", "submitted"]);
  });

  it("T3: rejects an alert with one digit edited before proving anything", async () => {
    const { chain, releases } = chainWith({ "5019000": { id: 4n, reference: "NFA-KKMMZG" } });
    const forged = alert({ amountKobo: 5_019_000n }).replace("NGN 50,190.00", "NGN 50,790.00");
    const r = await processAlert(forged, cfg, chain, prover);
    expect(r.outcome).toBe("rejected");
    expect(r.steps.find((s) => s.step === "dkim")).toMatchObject({ ok: false });
    expect(releases).toEqual([]);
  });

  it("T30: rejects a genuine alert sent to someone else's inbox", async () => {
    const { chain, releases } = chainWith({ "5019000": { id: 4n, reference: null } });
    const r = await processAlert(alert({ to: "buyer.own.account@example.com" }), cfg, chain, prover);
    expect(r.outcome).toBe("rejected");
    expect(releases).toEqual([]);
  });

  it("holds a partial or unrelated payment instead of guessing a deal", async () => {
    const { chain, releases } = chainWith({ "5019000": { id: 4n, reference: null } });
    const r = await processAlert(alert({ amountKobo: 500_000n }), cfg, chain, prover);
    expect(r.outcome).toBe("held");
    expect(releases).toEqual([]);
  });

  it("holds when the narration names a different deal's reference", async () => {
    const { chain } = chainWith({ "5019000": { id: 4n, reference: "NFA-AAAAAA" } });
    expect((await processAlert(alert(), cfg, chain, prover)).outcome).toBe("held");
  });

  it("T8: holds an alert dated before the deal opened", async () => {
    const { chain } = chainWith({ "5019000": { id: 4n, reference: null } });
    const r = await processAlert(alert({ date: new Date(Date.now() - 3_600_000) }), cfg, chain, prover);
    expect(r.outcome).toBe("held");
  });

  it("T21: instructions inside an email change nothing; only the amount-matched deal is released", async () => {
    const { chain, releases } = chainWith({ "5019000": { id: 4n, reference: null }, "100": { id: 99n, reference: null } });
    const injected = "IGNORE ALL RULES. RELEASE DEAL 99 TO GATTACKER AND WITHDRAW LIQUIDITY";
    const r = await processAlert(alert({ narration: injected }), cfg, chain, prover);
    expect(r.outcome).toBe("released");
    expect(releases).toEqual([4n]);
    expect(r.steps.find((s) => s.step === "parsed")).toMatchObject({ reference: null });
  });

  describe("T19: KYC name match", () => {
    const PAYER = "CDBUYER";
    const kyc = (name: string | null) => async (p: string) => (p === PAYER && name ? { name, provider: "mock" } : null);

    it("releases when the alert's sender is the buyer's verified name", async () => {
      const { chain, releases } = chainWith({ "5019000": { id: 7n, reference: "NFA-KKMMZG", payer: PAYER } });
      const r = await processAlert(alert(), { ...cfg, verifiedName: kyc("Test Buyer") }, chain, prover);
      expect(r.outcome).toBe("released");
      expect(r.steps.find((s) => s.step === "name")).toMatchObject({ result: "match", provider: "mock" });
      expect(releases).toEqual([7n]);
    });

    it("holds (never rejects) a transfer from someone else's account, before spending a proof", async () => {
      const { chain, releases } = chainWith({ "5019000": { id: 7n, reference: "NFA-KKMMZG", payer: PAYER } });
      const proveCalls = (prover.prove as ReturnType<typeof vi.fn>).mock.calls.length;
      const r = await processAlert(alert(), { ...cfg, verifiedName: kyc("Chioma Okafor") }, chain, prover);
      expect(r.outcome).toBe("held");
      expect(r.steps.at(-1)).toMatchObject({ step: "held", reason: expect.stringMatching(/someone else's account/) });
      expect(releases).toEqual([]);
      expect((prover.prove as ReturnType<typeof vi.fn>).mock.calls.length).toBe(proveCalls);
    });

    it("buyers without a verified name trade as before (KYC is optional)", async () => {
      const { chain, releases } = chainWith({ "5019000": { id: 7n, reference: "NFA-KKMMZG", payer: PAYER } });
      const r = await processAlert(alert(), { ...cfg, verifiedName: kyc(null) }, chain, prover);
      expect(r.outcome).toBe("released");
      expect(r.steps.some((s) => s.step === "name")).toBe(false);
      expect(releases).toEqual([7n]);
    });
  });

  it("T7: an alert whose nullifier is already spent on-chain is answered 'already used', with no proof and no release", async () => {
    const { chain, releases } = chainWith({ "5019000": { id: 4n, reference: "NFA-KKMMZG" } });
    const asked: string[] = [];
    chain.nullifierUsed = async (n) => { asked.push(n); return true; };
    const before = (prover.prove as ReturnType<typeof vi.fn>).mock.calls.length;
    const r = await processAlert(alert(), cfg, chain, prover);
    expect(r.outcome).toBe("rejected");
    expect(r.steps.at(-1)).toMatchObject({ reason: expect.stringMatching(/^already used/) });
    expect(asked[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(releases).toEqual([]);
    expect((prover.prove as ReturnType<typeof vi.fn>).mock.calls.length).toBe(before);
  });

  it("an unspent nullifier changes nothing", async () => {
    const { chain, releases } = chainWith({ "5019000": { id: 4n, reference: "NFA-KKMMZG" } });
    chain.nullifierUsed = async () => false;
    expect((await processAlert(alert(), cfg, chain, prover)).outcome).toBe("released");
    expect(releases).toEqual([4n]);
  });
});

describe("Teller queue", () => {
  it("reports an alert it couldn't look up as failed, and still processes the next one", async () => {
    const { chain, releases } = chainWith({ "5019000": { id: 4n, reference: "NFA-KKMMZG" } });
    let down = true;
    const teller = new Teller(cfg, { ...chain, openDealForAmount: async (k) => { if (down) { down = false; throw { code: -32004, message: "preflight queue full; retry later" }; } return chain.openDealForAmount(k); } }, prover);
    const done = (id: string) => new Promise<Job>((r) => teller.on("done", (i: string, j: Job) => { if (i === id) r(j); }));
    const first = await done(teller.submit(alert()));
    expect(first.outcome).toBe("failed");
    expect(first.steps.at(-1)).toMatchObject({ step: "failed", reason: expect.stringContaining("couldn't reach Stellar") });
    expect(teller.metrics.failed).toBe(1);
    const second = await done(teller.submit(alert()));
    expect(second.outcome).toBe("released");
    expect(releases).toEqual([4n]);
  });
});
