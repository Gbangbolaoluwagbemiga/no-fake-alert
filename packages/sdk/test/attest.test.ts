import { describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import {
  ATTEST_ERRORS, resultOrThrow, TESTNET, humanError, orderIdFor, orderTerms, signWebhook, verifyWebhook, watchOrder,
  webhookRegistration, webhookRegistrationMessage, type OrderView,
} from "../src";

describe("attest helpers", () => {
  it("maps a platform's order reference to a stable 32-byte id that hides it", async () => {
    const a = await orderIdFor("ORDER-1001");
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(await orderIdFor("ORDER-1001")).toBe(a);
    expect(await orderIdFor("ORDER-1002")).not.toBe(a);
    expect(a).not.toContain(Buffer.from("ORDER").toString("hex"));
  });

  it("builds order terms with a unique-amount default and a zero inbox hash for account-digit banks", () => {
    const t = orderTerms({ orderId: "00".repeat(32), bankId: "TESTBANK", recipientLast4: 3456, amountKobo: 5_000_000n });
    expect(t.add_offset).toBe(true);
    expect(t.expires_in).toBe(3600n);
    expect(Buffer.from(t.recipient_email_hash).equals(Buffer.alloc(32))).toBe(true);
    const h = "ab".repeat(32);
    expect(Buffer.from(orderTerms({ orderId: "", bankId: "TESTBANK", recipientEmailHash: h, recipientLast4: 1, amountKobo: 1n, addOffset: false }).recipient_email_hash).toString("hex")).toBe(h);
  });

  it("explains attest errors, including proof failures, in words", () => {
    const sim = (code: number) => `HostError: Error(Contract, #${code})\n contract:${TESTNET.contracts.attest} ... Error(Contract, #${code})`;
    expect(humanError(sim(7), "attest")).toBe(ATTEST_ERRORS[7]);
    expect(humanError(sim(110), "attest")).toMatch(/already/i);
    expect(humanError("Error(Contract, #4)", TESTNET.contracts.attest)).toBe(ATTEST_ERRORS[4]);
  });
});

describe("resultOrThrow", () => {
  it("surfaces the simulation's contract error code when the binding's Err has no message", () => {
    const err = { isOk: () => false, unwrap: () => { throw new Error(""); }, unwrapErr: () => ({ message: "" }) };
    expect(() => resultOrThrow({ result: err, simulation: { error: "HostError: Error(Contract, #110)" } })).toThrow(/#110/);
    try { resultOrThrow({ result: err, simulation: { error: "HostError: Error(Contract, #110)" } }); } catch (e) { expect(humanError(e, "attest")).toMatch(/already/i); }
    expect(resultOrThrow({ result: { isOk: () => true, unwrap: () => 5, unwrapErr: () => ({ message: "" }) } })).toBe(5);
  });
});

describe("watchOrder", () => {
  it("reports each status change once and stops when the order is verified", async () => {
    const statuses = [0, 0, 1];
    let i = 0;
    const seen: number[] = [];
    await new Promise<void>((done) => {
      watchOrder("GPLATFORM", "00".repeat(32), (o) => { seen.push(o.status); if (o.status === 1) setTimeout(done, 30); }, {
        intervalMs: 1,
        read: async () => ({ status: statuses[Math.min(i++, statuses.length - 1)] } as OrderView),
      });
    });
    expect(seen).toEqual([0, 1]);
    expect(i).toBe(statuses.length);
  });
});

describe("webhook signatures", () => {
  const secret = "whsec_test_only";
  const body = JSON.stringify({ id: "1", type: "payment_verified" });

  it("accepts the API's signature and rejects a changed body, a wrong secret, a bad header or a stale one", async () => {
    const now = 1_800_000_000;
    const h = await signWebhook(secret, body, now);
    expect(await verifyWebhook(secret, body, h, now + 10)).toBe(true);
    expect(await verifyWebhook(secret, body.replace("payment_verified", "order_opened"), h, now)).toBe(false);
    expect(await verifyWebhook("other", body, h, now)).toBe(false);
    expect(await verifyWebhook(secret, body, "v1=abc", now)).toBe(false);
    expect(await verifyWebhook(secret, body, null, now)).toBe(false);
    expect(await verifyWebhook(secret, body, h, now + 301)).toBe(false);
  });

  it("registration is signed by the platform key over the exact URL and time", () => {
    const kp = Keypair.random();
    const r = webhookRegistration(kp, "https://platform.example/nfa", 1_800_000_000);
    const msg = Buffer.from(webhookRegistrationMessage(r.platform, r.url, r.timestamp));
    expect(Keypair.fromPublicKey(r.platform).verify(msg, Buffer.from(r.signature, "base64"))).toBe(true);
    const other = Buffer.from(webhookRegistrationMessage(r.platform, "https://evil.example/", r.timestamp));
    expect(Keypair.fromPublicKey(r.platform).verify(other, Buffer.from(r.signature, "base64"))).toBe(false);
  });
});

// Reads the order verified by `pnpm --filter @nofakealert/scripts e2e:attest` (docs/EVIDENCE.md) from testnet.
describe.skipIf(!process.env.NFA_LIVE)("live testnet (NFA_LIVE=1)", () => {
  it("reads a verified order and its verification", async () => {
    const { orders } = await import("../src");
    const platform = "GBS5O7YGCAPHCQ3MR5ASMZOZ5KIXJT3BYWGLGWVWSAYTQG7BOZEVLC7Q";
    const id = "99144c7366c738030f294e74ba1d45c1dfd99c93d4258d8ef080c791cbec7c2c";
    const o = await orders().get(platform, id);
    expect(o.statusName).toBe("Verified");
    expect(o.amount_kobo).toBe(5_015_400n);
    expect(o.referenceText).toBe("NFA-A46T77");
    expect(await orders().isVerified(platform, id)).toBe(true);
    expect((await orders().verification(platform, id)).circuit_id).toBe("tb_credit");
  }, 30_000);
});
