import { describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { TESTNET } from "@nofakealert/sdk";
import { openStore } from "../src/store";
import { HELP, LINK_TTL_MS, tellerMessage, telegramRoutes, telegramService, type DealInfo } from "../src/telegram";
import type { IndexedEvent } from "../src/indexer";

const merchant = Keypair.random().publicKey();
const buyer = Keypair.random().publicKey();
const stranger = Keypair.random().publicKey();
const tellerKey = Keypair.random();
const deal: DealInfo = { id: "7", locker: merchant, payer: buyer, amount: 31_250_000n, nairaKobo: 5_001_300n, asset: TESTNET.contracts.usdc, state: 0, payBy: 1_900_000_000n, reference: "NFA-7F3K2Q" };

async function setup(t0 = 1_000_000_000_000) {
  const store = await openStore();
  const sent: Array<{ chat: string; text: string }> = [];
  let now = t0;
  const tg = telegramService({
    net: TESTNET, store, webUrl: "https://nfa.example",
    deal: async (id) => (id === "7" ? deal : null),
    ad: async (id) => (id === 8 ? { merchant, tellerSigner: tellerKey.publicKey() } : null),
    send: async (chat, text) => { sent.push({ chat, text }); },
    now: () => now,
  });
  return { tg, store, sent, tick: (ms: number) => { now += ms; }, now: () => now };
}
const ev = (topic: string, value: Record<string, unknown> = {}, contract = "escrow", dealId: string | null = "7"): IndexedEvent =>
  ({ id: `${topic}-${Math.random()}`, ledger: 1, tx: "ab".repeat(32), contract, topic, dealId, value, at: "" });
const signed = (purpose: "link" | "notify", ts: number, text = "", key = tellerKey) =>
  ({ merchant, adId: 8, ts, text, sig: Buffer.from(key.sign(Buffer.from(tellerMessage(purpose, merchant, 8, ts, text)))).toString("base64") });

describe("shared Telegram bot: linking", () => {
  it("a one-time code links a chat to an address, and can't be reused", async () => {
    const { tg } = await setup();
    const code = await tg.createLink(buyer);
    expect(await tg.handleText("100", `/start ${code}`)).toMatch(/Linked to/);
    expect(await tg.handleText("200", `/start ${code}`)).toMatch(/expired or was already used/);
    expect(await tg.linkedChats(buyer)).toBe(1);
  });
  it("the page that made a code sees it go from pending to linked, and to expired after an unlink from either side", async () => {
    const { tg, tick } = await setup();
    const code = await tg.createLink(buyer), other = await tg.createLink(buyer);
    expect(await tg.linkState(code)).toBe("pending");
    await tg.handleText("100", `/start ${code}`);
    expect(await tg.linkState(code)).toBe("linked");
    expect(await tg.linkState(other)).toBe("pending"); // someone else's code says nothing about this chat
    tick(LINK_TTL_MS + 1);
    expect(await tg.linkState(code)).toBe("linked"); // the code expires, the link doesn't
    expect(await tg.linkState(other)).toBe("expired");
    await tg.unlinkCode(code);
    expect(await tg.linkState(code)).toBe("expired");
    expect(await tg.linkedChats(buyer)).toBe(0);
    const again = await tg.createLink(buyer);
    await tg.handleText("100", `/start ${again}`);
    await tg.handleText("100", "/unlink");
    expect(await tg.linkState(again)).toBe("expired");
  });
  it("disconnecting one address leaves the chat's other addresses linked, and cancels an unused code", async () => {
    const { tg } = await setup();
    const a = await tg.createLink(buyer), b = await tg.createLink(merchant), unused = await tg.createLink(buyer);
    await tg.handleText("100", `/start ${a}`); await tg.handleText("100", `/start ${b}`);
    await tg.unlinkCode(a);
    expect([await tg.linkedChats(buyer), await tg.linkedChats(merchant)]).toEqual([0, 1]);
    await tg.unlinkCode(unused);
    expect(await tg.handleText("100", `/start ${unused}`)).toMatch(/expired or was already used/);
  });
  it("lists the address's open deals as soon as the chat is linked", async () => {
    const { tg, store } = await setup();
    await store.save([ev("deal_opened", { locker: merchant, payer: buyer })], "c1");
    expect(await tg.handleText("100", `/start ${await tg.createLink(buyer)}`)).toMatch(/Open now:\n#7 Funded · ₦50,013\.00/);
    expect(await tg.handleText("200", `/start ${await tg.createLink(stranger)}`)).not.toMatch(/Open now/);
  });
  it("the link route gives an app link that needs no website, and a guessed code learns nothing", async () => {
    const { tg } = await setup();
    const r = telegramRoutes(tg, () => "nfaBot", () => ({ ok: true, retryAfter: 0 }), () => "ip");
    const l = (await (await r.request("/link", { method: "POST", body: JSON.stringify({ address: buyer }) })).json()) as { code: string; appUrl: string; url: string };
    expect(l.appUrl).toBe(`tg://resolve?domain=nfaBot&start=${l.code}`);
    expect(await (await r.request(`/link/${l.code}`)).json()).toEqual({ state: "pending" });
    await tg.handleText("100", `/start ${l.code}`);
    expect(await (await r.request(`/link/${l.code}`)).json()).toEqual({ state: "linked" });
    expect(await (await r.request(`/link/${"A".repeat(24)}`)).json()).toEqual({ state: "expired" });
    expect(await (await r.request("/link/x")).json()).toEqual({ state: "expired" });
  });
  it("an expired code links nothing", async () => {
    const { tg, tick } = await setup();
    const code = await tg.createLink(buyer);
    tick(LINK_TTL_MS + 1);
    expect(await tg.handleText("100", `/start ${code}`)).toMatch(/expired/);
    expect(await tg.linkedChats(buyer)).toBe(0);
  });
  it("refuses something that isn't a Stellar address", async () => {
    const { tg } = await setup();
    await expect(tg.createLink("not-an-address")).rejects.toThrow(/Stellar address/);
  });
  it("/unlink stops every update to that chat", async () => {
    const { tg, sent } = await setup();
    await tg.handleText("100", `/start ${await tg.createLink(buyer)}`);
    expect(await tg.handleText("100", "/unlink")).toMatch(/no longer/);
    await tg.notify([ev("deal_released")]);
    expect(sent).toEqual([]);
  });
  it("/start alone and unknown text show the help", async () => {
    const { tg } = await setup();
    expect(await tg.handleText("1", "/start")).toBe(HELP);
    expect(await tg.handleText("1", "what is this")).toBe(HELP);
  });
});

describe("shared Telegram bot: who hears what", () => {
  it("a deal the network can't show yet, or a send that fails, is tried again and not lost", async () => {
    const store = await openStore();
    const sent: string[] = [], waits: number[] = [], logs: string[] = [];
    let lookups = 0, sends = 0, blocked = 0;
    const tg = telegramService({
      net: TESTNET, store, webUrl: "https://nfa.example", ad: async () => null,
      deal: async (id) => { if (id === "9") throw new Error("queue full"); lookups++; if (lookups === 1) throw new Error("queue full"); return lookups === 2 ? null : deal; },
      send: async (chat, text) => {
        if (chat === "blocked") { blocked++; throw Object.assign(new Error("bot was blocked"), { error_code: 403 }); }
        if (++sends === 1) throw new Error("network");
        sent.push(text);
      },
      wait: async (ms) => { waits.push(ms); }, log: (m) => { logs.push(m); },
    });
    await tg.handleText("b", `/start ${await tg.createLink(buyer)}`);
    expect(await tg.notify([ev("deal_opened")])).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatch(/send exactly ₦50,013\.00/);
    expect(waits).toEqual([1000, 2000, 1000]);
    expect(logs).toEqual([]);
    // What still can't be delivered is logged; a chat that blocked the bot is asked once.
    await tg.handleText("blocked", `/start ${await tg.createLink(merchant)}`);
    await tg.notify([ev("deal_opened")]);
    expect(blocked).toBe(1);
    await tg.notify([ev("deal_opened", {}, "escrow", "9")]);
    expect(logs).toEqual(["telegram update lost: send", "telegram update lost: deal lookup"]);
  });
  it("each party hears its own line; strangers and unlinked addresses hear nothing", async () => {
    const { tg, sent } = await setup();
    await tg.handleText("m", `/start ${await tg.createLink(merchant)}`);
    await tg.handleText("b", `/start ${await tg.createLink(buyer)}`);
    await tg.handleText("s", `/start ${await tg.createLink(stranger)}`);
    await tg.notify([ev("deal_opened")]);
    expect(sent.map((s) => s.chat).sort()).toEqual(["b", "m"]);
    expect(sent.find((s) => s.chat === "m")!.text).toMatch(/locked\. Expect exactly ₦50,013\.00 \(ref NFA-7F3K2Q\)/);
    expect(sent.find((s) => s.chat === "b")!.text).toMatch(/send exactly ₦50,013\.00/);
    expect(sent.every((s) => s.text.includes("https://nfa.example/deal/7"))).toBe(true);
  });
  it("release: the buyer is told the USDC is theirs; a dispute tells the payer to match the bond", async () => {
    const { tg, sent } = await setup();
    await tg.handleText("b", `/start ${await tg.createLink(buyer)}`);
    await tg.notify([ev("deal_released"), ev("dispute_opened", { locker_bond: "1" })]);
    expect(sent[0]!.text).toMatch(/3\.125 USDC released to you|released to you/);
    expect(sent[1]!.text).toMatch(/match the bond/);
  });
  it("the arbitration contract's own dispute_opened is not sent twice", async () => {
    const { tg, sent } = await setup();
    await tg.handleText("b", `/start ${await tg.createLink(buyer)}`);
    await tg.notify([ev("dispute_opened", {}, "arbitration")]);
    expect(sent).toEqual([]);
  });
  it("arbiters and platforms hear their own events", async () => {
    const { tg, sent } = await setup();
    const arbiter = Keypair.random().publicKey();
    await tg.handleText("a", `/start ${await tg.createLink(arbiter)}`);
    await tg.handleText("p", `/start ${await tg.createLink(stranger)}`);
    await tg.notify([
      ev("arbiter_assigned", { arbiter, rule_by: "1900000000" }, "arbitration"),
      ev("payment_verified", { platform: stranger, order_id: "ab".repeat(32), bank_id: "GTBANK", amount_kobo: "63900" }, "attest", null),
    ]);
    expect(sent.find((s) => s.chat === "a")!.text).toMatch(/You're the arbiter for deal #7/);
    expect(sent.find((s) => s.chat === "p")!.text).toMatch(/Payment verified on Stellar for order abababab… \(₦639\.00\)/);
  });
  it("one chat that follows both sides hears each event once", async () => {
    const { tg, sent } = await setup();
    await tg.handleText("x", `/start ${await tg.createLink(merchant)}`);
    await tg.handleText("x", `/start ${await tg.createLink(buyer)}`);
    await tg.notify([ev("deal_released")]);
    expect(sent).toHaveLength(1);
  });
  it("/deal reads the chain; /deals lists only the followed addresses' open deals", async () => {
    const { tg, store } = await setup();
    await store.save([ev("deal_opened", { locker: merchant, payer: buyer })], "c1");
    expect(await tg.handleText("z", "/deal 7")).toMatch(/Deal #7: Funded/);
    expect(await tg.handleText("z", "/deals")).toMatch(/doesn't follow any address/);
    await tg.handleText("z", `/start ${await tg.createLink(buyer)}`);
    expect(await tg.handleText("z", "/deals")).toMatch(/#7 Funded/);
  });
});

describe("shared Telegram bot: a merchant's Teller (private chat)", () => {
  it("a Teller-signed link makes a private chat that gets the Teller's alerts; public chats don't", async () => {
    const { tg, sent, now } = await setup();
    const ts = Math.floor(now() / 1000);
    await tg.handleText("pub", `/start ${await tg.createLink(merchant)}`);
    const code = await tg.tellerLink(signed("link", ts));
    expect(await tg.handleText("priv", `/start ${code}`)).toMatch(/merchant chat/);
    expect(await tg.tellerNotify(signed("notify", ts, "Alert held: no open deal for ₦119.00"))).toBe(1);
    expect(sent).toEqual([{ chat: "priv", text: "🔒 Teller: Alert held: no open deal for ₦119.00" }]);
  });
  it("refuses a signature from another key, a stale timestamp, a replay and someone else's ad", async () => {
    const { tg, now } = await setup();
    const ts = Math.floor(now() / 1000);
    await expect(tg.tellerLink(signed("link", ts, "", Keypair.random()))).rejects.toThrow(/Teller key/);
    await expect(tg.tellerLink(signed("link", ts - 3600))).rejects.toThrow(/5 minutes/);
    await expect(tg.tellerLink({ ...signed("link", ts), adId: 9 })).rejects.toThrow(/isn't this merchant's/);
    const body = signed("notify", ts, "hello");
    await tg.tellerNotify(body);
    await expect(tg.tellerNotify(body)).rejects.toThrow(/already delivered/);
  });
  it("a link signature can't be replayed as a notification", async () => {
    const { tg, now } = await setup();
    const ts = Math.floor(now() / 1000);
    const link = signed("link", ts, "");
    await expect(tg.tellerNotify({ ...link, text: "x" })).rejects.toThrow(/Teller key/);
  });
});
