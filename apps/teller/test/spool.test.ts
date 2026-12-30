import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { TESTBANK_CREDIT } from "@nofakealert/bank-templates";
import { initHasher } from "@nofakealert/prover";
import { loadOrCreateKey, signCreditAlert } from "@nofakealert/testbank";
import { alertKey, fileSpool } from "../src/spool";
import { watchInbox } from "../src/inbox";
import { Teller, type Job } from "../src/teller";
import type { PipelineConfig, TellerChain } from "../src/pipeline";

const root = join(import.meta.dirname, "../../..");
const inbox = "desk@merchant.example";
const cfg: PipelineConfig = {
  template: TESTBANK_CREDIT, circuitId: "tb_credit",
  circuit: { bytecode: "", abi: { parameters: [], return_type: null, error_types: {} } } as never,
  bankPublicKeyPem: readFileSync(join(root, "fixtures/testbank/keys/nfa2026.public.pem"), "utf8"),
  alertAddress: inbox, salts: { to: 7n, name: 9n },
};
const created = BigInt(Math.floor(Date.now() / 1000) - 60);
await initHasher();

const alert = () => signCreditAlert({ to: inbox, amountKobo: 5_001_300n, last4: "3456", senderName: "ADA OBI", narration: "NFA-7F3K2Q" }, loadOrCreateKey());

function setup(dir = mkdtempSync(join(tmpdir(), "nfa-spool-")), retryMs = [5, 5]) {
  const released: bigint[] = [];
  const net = { down: false };
  const chain: TellerChain = {
    openDealForAmount: async () => { if (net.down) throw new Error("fetch failed"); return { id: 7n, state: 0, nairaKobo: 5_001_300n, reference: null, createdAt: created }; },
    releaseWithProof: async (id) => { released.push(id); return "tx"; },
  };
  const prover = { prove: vi.fn(async () => ({ proof: new Uint8Array(1), publicInputs: new Uint8Array(1), witnessMs: 1, proveMs: 1 })) };
  const spool = fileSpool<Job["hint"]>(dir);
  const teller = new Teller(cfg, chain, prover, () => {}, { spool, retryMs });
  const settled = () => vi.waitFor(() => expect(teller.unfinished).toBe(0));
  const files = (d: string) => readdirSync(join(dir, d));
  return { dir, teller, spool, released, net, settled, files, chain, prover };
}

describe("Teller's saved queue (T58)", () => {
  it("saves an alert before saying it was received, privately, and deletes the email once finished", async () => {
    const s = setup();
    const eml = alert();
    s.teller.submit(eml, { dealId: "7" });
    const [f] = s.files("pending");
    expect(f).toBe(`${alertKey(eml)}.json`);
    expect(statSync(join(s.dir, "pending", f!)).mode & 0o077).toBe(0);
    await s.settled();
    expect(s.released).toEqual([7n]);
    expect(s.files("pending")).toEqual([]);
    expect(readFileSync(join(s.dir, "done.json"), "utf8")).not.toContain("ADA");
  });

  it("an alert caught by a restart is picked up by the next run and released once", async () => {
    const a = setup(undefined, [60_000]);
    const eml = alert();
    a.net.down = true;
    const id = a.teller.submit(eml);
    await vi.waitFor(() => expect(a.teller.jobs.get(id)?.retryInMs).toBe(60_000));
    a.teller.stop(); // the process ends while the alert waits for its retry
    const b = setup(a.dir);
    expect(b.teller.resume()).toBe(1);
    // Its mailbox lists the same email again: one job, not two.
    b.teller.submitOnce(eml);
    await b.settled();
    expect(b.released).toEqual([7n]);
    const c = setup(a.dir);
    expect(c.teller.resume()).toBe(0);
    expect(c.teller.submitOnce(eml)).toBeNull();
    // The merchant can still hand it over on purpose; the chain has the last word on reuse.
    expect(c.teller.submit(eml)).toBeTruthy();
    await c.settled();
  });

  it("tries again by itself when Stellar can't be reached, telling nobody to act until it gives up", async () => {
    const s = setup();
    const done: Array<[string, number | undefined]> = [];
    s.teller.on("done", (_id: string, j: Job) => { done.push([j.outcome, j.retryInMs]); if (done.length === 1) s.net.down = false; });
    s.net.down = true;
    const id = s.teller.submit(alert());
    await s.settled();
    expect([...s.teller.jobs.keys()]).toEqual([id]); // the same job, so a page following it sees the retry
    expect(done).toEqual([["failed", 5], ["released", undefined]]);
    expect(s.teller.metrics).toMatchObject({ alerts: 1, released: 1, failed: 0 });
  });

  it("sets an alert aside for the merchant when every retry fails, instead of dropping it", async () => {
    const s = setup();
    s.net.down = true;
    const eml = alert();
    s.teller.submit(eml);
    await s.settled();
    expect(s.files("pending")).toEqual([]);
    expect(s.files("failed")).toEqual([`${alertKey(eml)}.json`]);
    expect(s.teller.metrics).toMatchObject({ alerts: 1, failed: 1 });
    expect(s.spool.handled(alertKey(eml))).toBe(false);
  });

  it("a decision is final: a held or forged alert isn't retried", async () => {
    const s = setup();
    s.teller.submit(alert().replace("50,013.00", "50,018.00"));
    await s.settled();
    expect(s.teller.jobs.size).toBe(1);
    expect(s.teller.metrics.rejected).toBe(1);
    expect(s.files("failed")).toEqual([]);
  });

  it("an alert that crashes Teller every time stops being retried", () => {
    const s = setup();
    s.spool.save("k", { eml: "x", attempts: 99, receivedAt: 1 });
    s.teller.resume();
    expect(s.spool.pending()[0]!.attempts).toBe(3); // the last allowed attempt
  });

  it("the folder source moves a file only after Teller has saved it", () => {
    const dir = mkdtempSync(join(tmpdir(), "nfa-inbox-"));
    writeFileSync(join(dir, "a.eml"), "A");
    const w = watchInbox(dir, () => { expect(existsSync(join(dir, "a.eml"))).toBe(true); });
    w.close();
    expect(existsSync(join(dir, "processed/a.eml"))).toBe(true);
  });
});
