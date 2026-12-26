import { describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { join } from "node:path";
import type { AdView, DealView } from "@nofakealert/sdk";
import { buildServer } from "../src/server";
import type { Reader, Writer } from "../src/tools";

const M = "GCCZBRL77T3LUTQL2GSQ5A4JPHLKMW6BIAU63FTMGSZDGL5XG4I36OA6";
const ad = { id: 2, merchant: M, active: true, side: 0, liquidity: 250_000_0000n, locked: 0n, min_amount: 10_000_000n, max_amount: 1_000_000_000n, rate_kobo: 160_000n, recipient: { bank_id: "TESTBANK", last4: 3456 }, teller_signer: "GT" } as unknown as AdView;
const ref = new Uint8Array(32); ref.set(new TextEncoder().encode("NFA-KKMMZG"), 1);
const deal = { id: 9n, ad_id: 2, state: 0, amount: 30_000_000n, naira_kobo: 4_801_300n, reference: ref, recipient: { bank_id: "TESTBANK", last4: 3456 }, merchant: M, payer: "GPAYER", locker: M, pay_by: 1797403000n, terms: { default_window: 600n, auto_flag_after: 180n, escalate_after: 1800n, refund_after: 1797406600n }, nullifiers: [] } as unknown as DealView;
const reader: Reader = {
  ads: async () => [ad],
  deal: async () => deal,
  reputation: async () => ({ verified_trades: 12, manual_releases: 0, volume: 1_000_000_000n, disputes: 1, disputes_lost: 0, release_secs_total: 120n }),
  tellerLastSeen: async () => BigInt(Math.floor(Date.now() / 1000) - 60),
  recentDeals: async () => [{ ...deal, payer: "GWRITER" } as DealView],
  order: async () => { throw new Error("not used here"); },
  receipt: async () => { throw new Error("not used here"); },
  checkReceipt: async () => ({ ok: false, reason: "not used here" }),
};
const files = { creditCircuit: "", debitCircuit: "", bankKeyPem: "" };

async function connect(writer: Writer | null) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await buildServer(reader, writer, files).connect(a);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(b);
  return client;
}
const textOf = (r: unknown) => ((r as { content: Array<{ text: string }> }).content[0]!.text);

describe("nfa-mcp", () => {
  it("is read-only by default: no tool that writes is registered", async () => {
    const c = await connect(null);
    const names = (await c.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual(["check_receipt", "deal_status", "list_ads", "merchant_summary", "order_status"]);
    expect((await c.listTools()).tools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
  });

  it("list_ads shows rate, liquidity and proof-verified trades", async () => {
    const c = await connect(null);
    const out = JSON.parse(textOf(await c.callTool({ name: "list_ads", arguments: {} })));
    expect(out[0]).toMatchObject({ ad_id: 2, rate: "₦1,600.00 per USDC", proof_verified_trades: 12, teller: "auto-release (Teller)" });
  });

  it("deal_status gives the exact naira amount and reference to pay", async () => {
    const c = await connect(null);
    const out = JSON.parse(textOf(await c.callTool({ name: "deal_status", arguments: { deal_id: "9" } })));
    expect(out).toMatchObject({ naira_to_send: "₦48,013.00", reference: "NFA-KKMMZG", recipient_account: "****3456", state: "Waiting for payment", late_alerts_until: "2026-12-16T07:36:40.000Z" });
  });

  it("merchant_summary reports reputation and Teller liveness", async () => {
    const c = await connect(null);
    const out = JSON.parse(textOf(await c.callTool({ name: "merchant_summary", arguments: { merchant: M } })));
    expect(out.reputation).toMatchObject({ proof_verified_trades: 12, disputes: 1, avg_open_to_release: "10s" });
    expect(out.teller_last_seen).toMatch(/ago$/);
  });

  it("registers write tools only with a writer, and open_deal takes the ad for the configured account", async () => {
    const takeAd = vi.fn(async () => "abc123");
    const writer: Writer = { address: "GWRITER", takeAd, releaseWithProof: vi.fn(), claimPaid: vi.fn(), flagNotReceived: vi.fn(), escalate: vi.fn(), openOrder: vi.fn() };
    const c = await connect(writer);
    expect((await c.listTools()).tools.map((t) => t.name)).toEqual(expect.arrayContaining(["open_deal", "submit_proof", "raise_dispute", "open_order"]));
    const out = JSON.parse(textOf(await c.callTool({ name: "open_deal", arguments: { ad_id: 2, amount_usdc: "3" } })));
    expect(takeAd).toHaveBeenCalledWith(2, 30_000_000n);
    expect(out).toMatchObject({ tx: "abc123", next: "Send exactly ₦48,013.00 with narration NFA-KKMMZG." });
  });

  it("rejects bad input with a schema error instead of calling the chain", async () => {
    const c = await connect(null);
    const r = await c.callTool({ name: "deal_status", arguments: { deal_id: "nine" } });
    expect(r.isError).toBe(true);
  });

  it("live: the stdio server offers the platform tools and lists the real testnet ads", async () => {
    const transport = new StdioClientTransport({ command: "npx", args: ["tsx", join(import.meta.dirname, "../src/main.ts")], env: { ...process.env, NFA_MCP_WRITE: "0" } as Record<string, string> });
    const c = new Client({ name: "live", version: "1" });
    await c.connect(transport);
    expect((await c.listTools()).tools.map((t) => t.name)).toEqual(expect.arrayContaining(["order_status", "check_receipt"]));
    const out = JSON.parse(textOf(await c.callTool({ name: "list_ads", arguments: {} })));
    expect(Array.isArray(out)).toBe(true);
    expect(out.some((a: { bank: string }) => a.bank === "TESTBANK")).toBe(true);
    await c.close();
  }, 60_000);
});
