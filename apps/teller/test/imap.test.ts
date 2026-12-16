import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createTransport } from "nodemailer";
import { TESTBANK_CREDIT } from "@nofakealert/bank-templates";
import { initHasher } from "@nofakealert/prover";
import { loadOrCreateKey, signCreditAlert } from "@nofakealert/testbank";
import { checkDkim } from "../src/dkim-check";
import { watchImap, type ImapWatcher } from "../src/imap";
import { processAlert, type Prover, type TellerChain } from "../src/pipeline";

/**
 * Real IMAP round trip against GreenMail (a test mail server):
 *   docker run -d --rm --name nfa-greenmail -p 3025:3025 -p 3143:3143 \
 *     -e GREENMAIL_OPTS="-Dgreenmail.setup.test.all -Dgreenmail.hostname=0.0.0.0 -Dgreenmail.auth.disabled" greenmail/standalone:2.1.8
 *   IMAP_TEST_HOST=127.0.0.1 pnpm --filter @nofakealert/teller test
 * CI runs it with GreenMail as a service container. Skipped when IMAP_TEST_HOST is unset.
 */
const HOST = process.env.IMAP_TEST_HOST;
const root = join(import.meta.dirname, "../../..");
const pem = readFileSync(join(root, "fixtures/testbank/keys/nfa2026.public.pem"), "utf8");
const INBOX = `desk-${Date.now()}@merchant.example`;

describe.skipIf(!HOST)("IMAP inbox source (GreenMail)", () => {
  const got: string[] = [];
  let watcher: ImapWatcher;
  const bankAlert = signCreditAlert({ to: INBOX, amountKobo: 5_019_000n, last4: "3456", senderName: "TEST BUYER", narration: "NFA-KKMMZG" }, loadOrCreateKey());
  const unrelated = `From: friend@example.com\r\nTo: ${INBOX}\r\nSubject: lunch?\r\nDate: ${new Date().toUTCString()}\r\nMessage-ID: <x${Date.now()}@example.com>\r\n\r\nsee you at 1\r\n`;

  beforeAll(async () => {
    await initHasher();
    const smtp = createTransport({ host: HOST, port: 3025, secure: false, ignoreTLS: true });
    await smtp.sendMail({ envelope: { from: "alerts@testbank.nfa", to: INBOX }, raw: bankAlert });
    await smtp.sendMail({ envelope: { from: "friend@example.com", to: INBOX }, raw: unrelated });
    watcher = await watchImap(
      { host: HOST!, port: 3143, secure: false, user: INBOX, pass: "app-password", mailbox: "INBOX", from: ["alerts@testbank.nfa"], pollSecs: 60 },
      (eml) => got.push(eml),
    );
    for (let i = 0; i < 20 && got.length === 0; i++) { await watcher.check(); await new Promise((r) => setTimeout(r, 250)); }
  }, 30_000);

  afterAll(async () => { await watcher?.close(); });

  it("fetches only the bank's alert, never other mail", () => {
    expect(got).toHaveLength(1);
    expect(got[0]).toContain("Subject: TestBank Credit");
    expect(got.some((e) => e.includes("lunch?"))).toBe(false);
  });

  it("the DKIM signature survives SMTP delivery and IMAP fetch", () => {
    expect(checkDkim(got[0]!, TESTBANK_CREDIT, pem)).toMatchObject({ ok: true });
  });

  it("the fetched alert goes through the pipeline to a release", async () => {
    const created = BigInt(Math.floor(Date.now() / 1000) - 60);
    const releases: bigint[] = [];
    const chain: TellerChain = {
      openDealForAmount: async (k) => (k === 5_019_000n ? { id: 3n, state: 0, nairaKobo: k, reference: "NFA-KKMMZG", createdAt: created } : null),
      releaseWithProof: async (id) => { releases.push(id); return "ab".repeat(32); },
    };
    const prover: Prover = { prove: vi.fn(async () => ({ proof: new Uint8Array(4), publicInputs: new Uint8Array(32 * 14), witnessMs: 1, proveMs: 1 })) };
    const cfg = { template: TESTBANK_CREDIT, circuitId: "tb_credit", circuit: {} as never, bankPublicKeyPem: pem, alertAddress: INBOX, salts: { to: 7n, name: 0n } };
    const r = await processAlert(got[0]!, cfg, chain, prover);
    expect(r.outcome).toBe("released");
    expect(releases).toEqual([3n]);
  });

  it("marks the alert seen, so it is never submitted twice", async () => {
    expect(await watcher.check()).toBe(0);
    expect(got).toHaveLength(1);
  });
});
