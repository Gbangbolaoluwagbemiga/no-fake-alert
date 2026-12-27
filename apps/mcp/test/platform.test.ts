import { Buffer } from "node:buffer";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CompiledCircuit, InputMap } from "@noir-lang/noir_js";
import { TESTBANK_CREDIT } from "@nofakealert/bank-templates";
import { buildAlertInputs, initHasher, modulusFromKey, proveWasm } from "@nofakealert/prover";
import { orderIdFor, type OrderView, type ReceiptCheck } from "@nofakealert/sdk";
import { buildServer } from "../src/server";
import { liveReader } from "../src/live";
import { receiptIdFrom, type Reader, type StoredReceipt, type Writer } from "../src/tools";

const PLATFORM = "GDUXS2L6M66733HJ7TM7GQ7DM4H666QGRTEJAHDQK37BDBL42Q2SW4YP";
const ref = new Uint8Array(32); ref.set(new TextEncoder().encode("NFA-DEYW9Z"), 1);
const now = Math.floor(Date.now() / 1000);
const order = (o: Partial<OrderView> = {}): OrderView => ({
  id: "ab".repeat(32), order_id: Buffer.alloc(32, 0xab), platform: PLATFORM, bank_id: "TESTBANK", amount_kobo: 5_032_600n,
  recipient_last4: 3456, recipient_email_hash: Buffer.alloc(32, 1), reference: Buffer.from(ref), status: 1, statusName: "Verified",
  referenceText: "NFA-DEYW9Z", created_at: BigInt(now - 60), expires_at: BigInt(now + 3600), ...o,
}) as OrderView;

const RID = "0123456789abcdef0123";
const stored = (sameAlert = [RID]): StoredReceipt => ({ id: RID, circuit: "tb_debit", proof: Buffer.alloc(64, 7).toString("base64"), publicInputs: Buffer.alloc(64, 1).toString("base64"), createdAt: "2026-12-18T10:00:00Z", sameAlert });
const genuine: ReceiptCheck = {
  ok: true, keyRegistered: true, alertSpent: false,
  // A made-up registered bank id: the genuine path. TestBank receipts are always demo (below).
  facts: { bankId: "SOMEBANK", kind: "debit", amountKobo: 5_001_300n, accountLast4: "3456", showsAccount: true, timestamp: 1797500000, reference: null, nullifier: "aa" },
};

function fakeReader(over: Partial<Reader> = {}): Reader {
  const no = async () => { throw new Error("not used"); };
  return { ads: no, deal: no, reputation: no, tellerLastSeen: no, recentDeals: no, order: async () => order(), receipt: async () => stored(), checkReceipt: async () => genuine, ...over } as Reader;
}
const files = { creditCircuit: "", debitCircuit: "", bankKeyPem: "" };
async function connect(reader: Reader, writer: Writer | null = null) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await buildServer(reader, writer, files).connect(a);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(b);
  return client;
}
const call = async (c: Client, name: string, args: Record<string, unknown>) => {
  const r = (await c.callTool({ name, arguments: args })) as { content: Array<{ text: string }>; isError?: boolean };
  return { isError: r.isError === true, text: r.content[0]!.text };
};

describe("order_status (platform orders on nfa_attest)", () => {
  it("hashes the platform's own order ref into the on-chain id and reports payment_proven", async () => {
    const get = vi.fn(async () => order());
    const c = await connect(fakeReader({ order: get }));
    const out = JSON.parse((await call(c, "order_status", { platform: PLATFORM, order_ref: "P2P-ORDER-42" })).text);
    expect(get).toHaveBeenCalledWith(PLATFORM, await orderIdFor("P2P-ORDER-42"));
    expect(out).toMatchObject({ payment_proven: true, status: "Payment proven", naira_to_send: "₦50,326.00", reference: "NFA-DEYW9Z", recipient_account: "****3456", binds_recipient_inbox: true });
  });

  it("says an open order past its expiry is expired, and never proven", async () => {
    const c = await connect(fakeReader({ order: async () => order({ status: 0, statusName: "Open", expires_at: BigInt(now - 5) }) }));
    const out = JSON.parse((await call(c, "order_status", { platform: PLATFORM, order_id: "ab".repeat(32) })).text);
    expect(out).toMatchObject({ payment_proven: false, status: "Expired (no proof arrived in time)" });
  });

  it("needs an order id or ref, and rejects a malformed id before reading the chain", async () => {
    const get = vi.fn(async () => order());
    const c = await connect(fakeReader({ order: get }));
    expect((await call(c, "order_status", { platform: PLATFORM })).isError).toBe(true);
    expect((await call(c, "order_status", { platform: PLATFORM, order_id: "1234" })).isError).toBe(true);
    expect(get).not.toHaveBeenCalled();
  });
});

describe("check_receipt (alert receipts traders share)", () => {
  it("takes a full receipt link, re-checks the bytes and reports what was proven", async () => {
    const receipt = vi.fn(async () => stored());
    const check = vi.fn(async () => genuine);
    const c = await connect(fakeReader({ receipt, checkReceipt: check }));
    const out = JSON.parse((await call(c, "check_receipt", { receipt: `https://no-fake-alert.vercel.app/r/${RID}` })).text);
    expect(receipt).toHaveBeenCalledWith(RID);
    expect(check).toHaveBeenCalledWith(expect.objectContaining({ circuit: "tb_debit", proof: Buffer.alloc(64, 7) }));
    expect(out).toMatchObject({ verdict: "Genuine bank alert, proven on Stellar", amount: "₦50,013.00", account: "****3456", account_role: "sent to", receipts_for_this_alert: 1 });
    expect(out.advice).toHaveLength(1);
  });

  it("never invents account digits for a bank whose proofs hide them (Zenith, D-049)", async () => {
    const c = await connect(fakeReader({ checkReceipt: async () => ({ ...genuine, facts: { ...genuine.facts, bankId: "ZENITH", kind: "credit", accountLast4: "0000", showsAccount: false } }) as ReceiptCheck }));
    const text = (await call(c, "check_receipt", { receipt: RID })).text;
    expect(text).not.toContain("0000");
    expect(JSON.parse(text).account).toMatch(/^not shown/);
  });

  it("never calls a TestBank receipt genuine: anyone can make a TestBank alert", async () => {
    const c = await connect(fakeReader({ checkReceipt: async () => ({ ...genuine, facts: { ...genuine.facts, bankId: "TESTBANK" } }) as ReceiptCheck }));
    const out = JSON.parse((await call(c, "check_receipt", { receipt: RID })).text);
    expect(out.verdict).toBe("Demo receipt (TestBank): not proof of a real payment");
    expect(out.advice.join(" ")).toMatch(/Never release real money/);
  });

  it("warns when the alert was shown to several people, already used, or signed by an unregistered key", async () => {
    const c = await connect(fakeReader({ receipt: async () => stored([RID, "ffffffffffffffffffff"]), checkReceipt: async () => ({ ...genuine, keyRegistered: false, alertSpent: true }) as ReceiptCheck }));
    const out = JSON.parse((await call(c, "check_receipt", { receipt: RID })).text);
    expect(out.verdict).toMatch(/isn't registered/);
    expect(out.advice.join(" ")).toMatch(/Don't rely on it/);
    expect(out.advice.join(" ")).toMatch(/2 receipts/);
    expect(out.advice.join(" ")).toMatch(/already paid/);
  });

  it("says plainly when the proof fails, and when the receipt doesn't exist", async () => {
    let c = await connect(fakeReader({ checkReceipt: async () => ({ ok: false, reason: "Stellar's verifier rejected this proof." }) }));
    expect(JSON.parse((await call(c, "check_receipt", { receipt: RID })).text)).toMatchObject({ verdict: "NOT a valid proof", advice: "Treat the payment as unproven." });
    c = await connect(fakeReader({ receipt: async () => { throw new Error("404"); } }));
    const missing = await call(c, "check_receipt", { receipt: RID });
    expect(missing.isError).toBe(true);
    expect(missing.text).toMatch(/No such receipt.*don't release/);
  });

  it("refuses anything that isn't a receipt link without fetching", async () => {
    const receipt = vi.fn(async () => stored());
    const c = await connect(fakeReader({ receipt }));
    expect((await call(c, "check_receipt", { receipt: "https://evil.example/r/../../etc" })).isError).toBe(true);
    expect(receipt).not.toHaveBeenCalled();
    expect(receiptIdFrom(`https://x/r/${RID}?utm=1`)).toBe(RID);
    expect(receiptIdFrom(`${RID}0`)).toBeNull();
  });
});

describe("open_order (write, only when enabled)", () => {
  it("opens the order as the configured platform key, in kobo, and tells the agent the unique amount", async () => {
    const openOrder = vi.fn(async () => ({ order: order({ status: 0, statusName: "Open" }), tx: "tx1" }));
    const writer = { address: PLATFORM, openOrder } as unknown as Writer;
    const c = await connect(fakeReader(), writer);
    const out = JSON.parse((await call(c, "open_order", { order_ref: "P2P-ORDER-43", recipient_last4: 3456, amount_naira: "50,000" })).text);
    expect(openOrder).toHaveBeenCalledWith(expect.objectContaining({ orderId: await orderIdFor("P2P-ORDER-43"), bankId: "TESTBANK", amountKobo: 5_000_000n, addOffset: true, expiresIn: 3600 }));
    expect(out).toMatchObject({ tx: "tx1", payment_proven: false, next: expect.stringMatching(/send exactly ₦50,326\.00/) });
  });

  it("is not offered without a writer", async () => {
    const c = await connect(fakeReader());
    const r = await c.callTool({ name: "open_order", arguments: { order_ref: "x", recipient_last4: 1, amount_naira: "1" } });
    expect(r.isError).toBe(true);
  });
});

describe("live, against Stellar testnet", () => {
  it("order_status reads a real platform order that a proof verified", async () => {
    const c = await connect(liveReader());
    const out = JSON.parse((await call(c, "order_status", { platform: PLATFORM, order_id: "676511bafdcec8a6c3109950d588c1c4bb32c7521ded2f2e19510d2f57d318dd" })).text);
    expect(out).toMatchObject({ payment_proven: true, status: "Payment proven", naira_to_send: "₦18,597.00", recipient_bank: "TESTBANK", recipient_account: "****3456" }); // the example on /developers
  }, 60_000);

  it("check_receipt verifies a real proof on-chain, and rejects it with one public input changed", async () => {
    await initHasher();
    const root = join(import.meta.dirname, "../../..");
    const eml = await readFile(join(root, "fixtures/testbank/credit-50013.eml"), "utf8");
    const circuit = JSON.parse(await readFile(join(root, "apps/web/public/circuits/testbank_credit.json"), "utf8")) as CompiledCircuit;
    const { inputs } = buildAlertInputs(eml, TESTBANK_CREDIT, modulusFromKey(await readFile(join(root, "fixtures/testbank/keys/nfa2026.public.pem"), "utf8")), { to: 1n, name: 2n });
    const p = await proveWasm(circuit, inputs as unknown as InputMap);
    const bytes = (pi: Uint8Array) => ({ id: RID, circuit: "tb_credit", proof: Buffer.from(p.proof).toString("base64"), publicInputs: Buffer.from(pi).toString("base64"), createdAt: "", sameAlert: [RID] });
    // The real chain check, with the bytes served locally instead of publishing another receipt.
    const real = liveReader();
    let c = await connect({ ...real, receipt: async () => bytes(p.publicInputs) });
    const ok = JSON.parse((await call(c, "check_receipt", { receipt: RID })).text);
    expect(ok).toMatchObject({ bank: "TESTBANK", kind: "credit", amount: "₦50,013.00" });
    // Verified by the real chain and the key is registered, but it's TestBank, so: demo.
    expect(ok).toMatchObject({ verdict: "Demo receipt (TestBank): not proof of a real payment", bank_key_registered: true });

    const forged = Uint8Array.from(p.publicInputs);
    forged[forged.length - 1]! ^= 1;
    c = await connect({ ...real, receipt: async () => bytes(forged) });
    expect(JSON.parse((await call(c, "check_receipt", { receipt: RID })).text)).toMatchObject({ verdict: "NOT a valid proof" });
  }, 180_000);
});
