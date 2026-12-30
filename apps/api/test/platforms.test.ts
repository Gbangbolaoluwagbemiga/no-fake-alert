import { createServer } from "node:http";
import { describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { TESTNET, verifyWebhook, webhookRegistration, type WebhookEvent } from "@nofakealert/sdk";
import { checkRegistration, checkWebhookUrl, platformService, toWebhookEvent } from "../src/platforms";
import { isPrivateAddress, postPublic, publicLookup } from "../src/webhook-send";
import { openStore } from "../src/store";
import type { IndexedEvent } from "../src/indexer";
import type { Store } from "../src/store";

const publicDns = async () => ["93.184.216.34"];
const ORDER = "ab".repeat(32);
const event = (platform: string, topic = "payment_verified"): IndexedEvent => ({
  id: `0000-${topic}`, ledger: 100, tx: "cd".repeat(32), contract: "attest", topic, dealId: null,
  value: { platform, order_id: ORDER, amount_kobo: "5099500", bank_id: "TESTBANK" }, at: "2026-12-17T17:00:00Z",
});

describe("webhook URL safety (no SSRF)", () => {
  it("flags private, loopback, link-local, CGNAT and multicast addresses", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1",
      // The same private addresses in their other spellings, and tunnels that lead back to IPv4.
      "::ffff:7f00:1", "0:0:0:0:0:ffff:a00:5", "::ffff:a9fe:a9fe", "::127.0.0.1", "64:ff9b::7f00:1", "2002:7f00:1::", "192.0.0.1", "not an ip"])
      expect(isPrivateAddress(ip), ip).toBe(true);
    for (const ip of ["93.184.216.34", "172.32.0.1", "100.128.0.1", "2606:4700::1111", "::ffff:5db8:d822"]) expect(isPrivateAddress(ip), ip).toBe(false);
  });

  it("requires https and a public address; refuses credentials, localhost and the cloud metadata service", async () => {
    expect((await checkWebhookUrl("https://platform.example/hook", { resolve: publicDns })).ok).toBe(true);
    expect(await checkWebhookUrl("http://platform.example/hook", { resolve: publicDns })).toMatchObject({ ok: false, reason: expect.stringMatching(/https/) });
    expect((await checkWebhookUrl("https://user:pw@platform.example/", { resolve: publicDns })).ok).toBe(false);
    expect((await checkWebhookUrl("https://localhost/hook")).ok).toBe(false);
    expect((await checkWebhookUrl("https://169.254.169.254/latest/meta-data")).ok).toBe(false);
    expect((await checkWebhookUrl("https://[::ffff:127.0.0.1]/hook")).ok).toBe(false);
    expect((await checkWebhookUrl("https://[::ffff:10.0.0.5]/hook")).ok).toBe(false);
    expect((await checkWebhookUrl("https://rebind.example/", { resolve: async () => ["93.184.216.34", "10.0.0.5"] })).ok).toBe(false);
    expect((await checkWebhookUrl("not a url")).ok).toBe(false);
  });
});

describe("webhook registration", () => {
  it("accepts only a fresh signature by the platform key over this exact URL", () => {
    const kp = Keypair.random();
    const now = 1_800_000_000;
    const reg = webhookRegistration(kp, "https://platform.example/hook", now);
    expect(checkRegistration(reg, now)).toBeNull();
    expect(checkRegistration({ ...reg, url: "https://attacker.example/" }, now)).toMatch(/signature/);
    expect(checkRegistration({ ...reg, platform: Keypair.random().publicKey() }, now)).toMatch(/signature/);
    expect(checkRegistration(reg, now + 301)).toMatch(/timestamp/);
    expect(checkRegistration({ ...reg, platform: "CAAAA" }, now)).toMatch(/G… account/);
  });
});

describe("webhook connection (T57: DNS that changes after the check)", () => {
  it("connects only to an address it checked itself, so a rebinding name can't reach a private one", async () => {
    let hits = 0;
    const server = createServer((_q, r) => { hits++; r.end(); });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address() as { port: number };
    // The first answer is public, so the URL check passes; the connection's own lookup gets loopback.
    const answers = [["93.184.216.34"], ["127.0.0.1"]];
    const resolve = async () => answers.shift()!;
    const url = `https://rebind.example:${port}/hook`;
    expect((await checkWebhookUrl(url, { resolve })).ok).toBe(true);
    await expect(postPublic(resolve)(url, {}, "{}")).rejects.toThrow(/private address/);
    await expect(postPublic()(`https://127.0.0.1:${port}/hook`, {}, "{}")).rejects.toThrow(/private address/);
    await expect(postPublic()(`https://[::ffff:127.0.0.1]:${port}/hook`, {}, "{}")).rejects.toThrow(/private address/);
    server.close();
    expect(hits).toBe(0);
  });

  it("hands the connection the very address that was checked", async () => {
    const look = (all: boolean) => new Promise((ok) => publicLookup(async () => ["93.184.216.34"])("x.example", { all }, (e, a, f) => ok([e, a, f])));
    expect(await look(false)).toEqual([null, "93.184.216.34", 4]);
    expect(await look(true)).toEqual([null, [{ address: "93.184.216.34", family: 4 }], undefined]);
  });
});

describe("webhook delivery", () => {
  async function setup(store?: Store) {
    store ??= await openStore();
    const sent: Array<{ url: string; body: string; sig: string | null; id: string | null }> = [];
    let replies: Array<number | Error> = [];
    let clock = 1_800_000_000_000;
    const fetchImpl = (async (url: string, init: RequestInit) => {
      const h = new Headers(init.headers);
      sent.push({ url, body: String(init.body), sig: h.get("nfa-signature"), id: h.get("nfa-event-id") });
      const r = replies.shift() ?? 200;
      if (r instanceof Error) throw r;
      return new Response(null, { status: r });
    }) as unknown as typeof fetch;
    const make = () => platformService({ net: TESTNET, store: store!, log: () => {}, fetchImpl, retryMs: [1_000, 60_000], resolve: publicDns, now: () => clock });
    const svc = make();
    const kp = Keypair.random();
    const reg = await svc.register(webhookRegistration(kp, "https://platform.example/hook"));
    if (!reg.ok) throw new Error(reg.reason);
    return { svc, make, store, kp, secret: reg.secret, sent, reply: (...r: Array<number | Error>) => { replies = r; }, wait: (ms: number) => { clock += ms; } };
  }

  it("signs each nfa-attest event for its platform so the platform can verify it", async () => {
    const { svc, kp, secret, sent } = await setup();
    await svc.queue([event(kp.publicKey()), { ...event(Keypair.random().publicKey()), id: "other" }, { ...event(kp.publicKey()), id: "escrow", contract: "escrow" }]);
    await svc.pump();
    expect(sent).toHaveLength(1);
    const body = JSON.parse(sent[0]!.body) as WebhookEvent;
    expect(body).toMatchObject({ type: "payment_verified", platform: kp.publicKey(), orderId: ORDER, data: { amount_kobo: "5099500" } });
    expect(await verifyWebhook(secret, sent[0]!.body, sent[0]!.sig)).toBe(true);
    expect(await verifyWebhook("whsec_wrong", sent[0]!.body, sent[0]!.sig)).toBe(false);
    expect((await svc.deliveries(kp.publicKey()))[0]).toMatchObject({ status: 200, attempts: 1 });
  });

  it("keeps trying until the platform answers 2xx, with the same event id each time", async () => {
    const a = await setup();
    a.reply(503, new Error("ECONNRESET"), 200);
    await a.svc.queue([event(a.kp.publicKey())]);
    await a.svc.pump();
    await a.svc.pump();
    expect(a.sent).toHaveLength(1); // not due yet
    a.wait(1_000);
    await a.svc.pump();
    a.wait(60_000);
    await a.svc.pump();
    expect((await a.svc.deliveries(a.kp.publicKey()))[0]).toMatchObject({ status: 200, attempts: 3, error: null });
    expect(new Set(a.sent.map((s) => s.id)).size).toBe(1);
    a.wait(10 * 60_000);
    await a.svc.pump();
    expect(a.sent).toHaveLength(3); // delivered: never sent again
  });

  it("stops at 410 Gone, or when the retries run out, and says so", async () => {
    const a = await setup();
    a.reply(410);
    await a.svc.queue([event(a.kp.publicKey())]);
    await a.svc.pump();
    a.reply(404, 404, 404, 404);
    await a.svc.queue([event(a.kp.publicKey(), "order_opened")]);
    for (const ms of [0, 1_000, 60_000, 3_600_000]) { a.wait(ms); await a.svc.pump(); }
    expect(a.sent).toHaveLength(1 + 3);
    expect((await a.store.recentHooks(a.kp.publicKey(), 5)).map((r) => [r.type, r.state, r.attempts])).toEqual([["order_opened", "failed", 3], ["payment_verified", "failed", 1]]);
  });

  it("a delivery survives a restart, and reading the same events again doesn't repeat it", async () => {
    const a = await setup();
    const e = event(a.kp.publicKey());
    await a.svc.queue([e]); // the server stops here: queued, never sent
    const next = a.make();
    await next.queue([e]); // the cursor hadn't moved, so the new process reads the event again
    await next.pump();
    await next.queue([e]);
    await next.pump();
    expect(a.sent).toHaveLength(1);
  });

  it("re-registering rotates the secret, for waiting deliveries too", async () => {
    const a = await setup();
    a.reply(500);
    await a.svc.queue([event(a.kp.publicKey())]);
    await a.svc.pump();
    const again = await a.svc.register(webhookRegistration(a.kp, "https://platform.example/hook"));
    if (!again.ok) throw new Error(again.reason);
    expect(again.secret).not.toBe(a.secret);
    a.wait(1_000);
    await a.svc.pump();
    expect(await verifyWebhook(again.secret, a.sent[1]!.body, a.sent[1]!.sig)).toBe(true);
  });

  it("the HTTP endpoint refuses an unsigned registration", async () => {
    const { svc } = await setup();
    const app = svc.routes();
    const kp = Keypair.random();
    const forged = { ...webhookRegistration(kp, "https://platform.example/hook"), platform: Keypair.random().publicKey() };
    const res = await app.request("/webhooks", { method: "POST", body: JSON.stringify(forged), headers: { "content-type": "application/json" } });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/signature/);
    expect((await app.request("/orders/GBAD/xyz")).status).toBe(400);
  });

  it("maps indexed events to webhook bodies and ignores other contracts", () => {
    expect(toWebhookEvent(event("GPLATFORM"))).toMatchObject({ type: "payment_verified", orderId: ORDER });
    expect(toWebhookEvent({ ...event("GPLATFORM"), contract: "escrow" })).toBeNull();
  });
});

describe("jsonSafe", () => {
  it("turns bigints into strings and any byte array into hex", async () => {
    const { jsonSafe } = await import("../src/platforms");
    expect(jsonSafe({ a: 5n, b: Buffer.from([1, 2]), c: new Uint8Array([255]), d: [{ e: 1n }] })).toEqual({ a: "5", b: "0102", c: "ff", d: [{ e: "1" }] });
  });
});
