import { randomBytes } from "node:crypto";
import { Hono } from "hono";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { assetSymbol, formatAsset, formatNaira, tellerMessage, type NfaNetwork } from "@nofakealert/sdk";
import type { IndexedEvent } from "./indexer";
import type { Store } from "./store";
import { errMsg } from "./err";

/**
 * The shared Telegram bot: one bot for every user, run by the API (it is up whenever the API
 * is). A Telegram chat follows Stellar addresses; the indexer's on-chain events decide who
 * hears what, so the bot stays in sync with the app without anyone's laptop being on.
 *
 * Two kinds of link:
 * - **Public** (from the web app's "Get Telegram updates"): the chat follows an address's deals.
 *   Everything it then receives is already public on-chain (amounts, states, links), which is
 *   why no wallet signature is needed: following an address reveals nothing stellar.expert
 *   doesn't. No bank details and no email content are ever sent.
 * - **Private** (requested by a merchant's Teller, signed with its scoped `teller_signer` key):
 *   the chat also gets that Teller's own alerts (held payments, proof failures). Those mention
 *   amounts from the merchant's bank email, so only a chat the Teller vouched for receives them.
 *
 * The bot holds no keys and can't move funds. Commands only read.
 */

export const LINK_TTL_MS = 10 * 60_000;
const MAX_CHATS_PER_ADDRESS = 5;
const MAX_ADDRESSES_PER_CHAT = 5;
const TELLER_SKEW_SECS = 300;

export interface DealInfo { id: string; locker: string; payer: string; amount: bigint; nairaKobo: bigint; asset: string; state: number; payBy: bigint; reference: string | null }
export interface AdInfo { merchant: string; tellerSigner: string | null }

export interface TelegramDeps {
  net: NfaNetwork;
  store: Store;
  webUrl: string;
  deal(id: string): Promise<DealInfo | null>;
  ad(id: number): Promise<AdInfo | null>;
  send(chatId: string, text: string): Promise<void>;
  now?: () => number;
  /** Reports an update that couldn't be delivered. Never carries the message or the chat. */
  log?: (m: string, d?: Record<string, unknown>) => void;
  wait?: (ms: number) => Promise<unknown>;
}

type ChatLink = { chat: string; private: boolean };
type Code = { address: string; private: boolean; exp: number };
type Used = { chat: string; address: string };
export type LinkState = "pending" | "linked" | "expired";

const STATE = ["Funded", "Paid (claimed)", "Disputed", "Released", "Refunded", "Resolved"];
const lagosTime = (unix: bigint) => new Date(Number(unix) * 1000).toLocaleTimeString("en-NG", { timeZone: "Africa/Lagos", hour: "2-digit", minute: "2-digit" });
export const isAddress = (a: string) => StrKey.isValidEd25519PublicKey(a) || StrKey.isValidContract(a);
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/** Telegram answered and said no (bot blocked, chat gone): asking again won't change that. */
const refused = (e: unknown) => { const c = (e as { error_code?: number } | null)?.error_code; return c === 400 || c === 403; };

export { tellerMessage };

export const HELP = [
  "No Fake Alert updates.",
  "Link this chat from the app: open your wallet menu → Get Telegram updates. Merchants: your Teller prints a private link.",
  "/deals - open deals of the addresses this chat follows",
  "/deal <id> - one deal's state",
  "/unlink - stop all updates to this chat",
  "Screenshots can't be proven; only the bank's signed email can, and your own Teller reads it on your machine.",
].join("\n");

export const EML_REPLY =
  "The shared bot doesn't accept bank emails: they would pass through NFA's server. Let your Teller read your inbox on your own machine, or run Teller with your own bot (TELEGRAM_ACCEPT_EML) if you accept Telegram seeing the email.";
export const PHOTO_REPLY =
  "📷 A screenshot can't be proven: anyone can edit one in a minute (that is the fake-alert scam). Only the bank's signed alert email can, and your Teller proves it on your own machine.";

export function telegramService(d: TelegramDeps) {
  const now = d.now ?? Date.now;
  const wait = d.wait ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));

  /**
   * A new deal can be missing for a few seconds on some of the public RPC's servers, and Telegram
   * can drop a request. Giving up at once would lose the update for good, so try again first.
   */
  async function persist<T>(what: string, dealId: string | null, fn: () => Promise<T | null>, final: (e: unknown) => boolean = () => false): Promise<T | null> {
    let last: unknown = "not found";
    for (let i = 0; i < 4; i++) {
      if (i) await wait(i * 1_000);
      try { const r = await fn(); if (r !== null) return r; } catch (e) { last = e; if (final(e)) break; }
    }
    d.log?.(`telegram update lost: ${what}`, { deal: dealId, error: errMsg(last) });
    return null;
  }
  const kv = {
    chats: async (addr: string) => JSON.parse((await d.store.getKv(`tg.chats.${addr}`)) ?? "[]") as ChatLink[],
    addrs: async (chat: string) => JSON.parse((await d.store.getKv(`tg.addrs.${chat}`)) ?? "[]") as string[],
    setChats: (addr: string, v: ChatLink[]) => d.store.setKv(`tg.chats.${addr}`, JSON.stringify(v)),
    setAddrs: (chat: string, v: string[]) => d.store.setKv(`tg.addrs.${chat}`, JSON.stringify(v)),
  };
  const dealUrl = (id: string) => `${d.webUrl}/deal/${id}`;

  async function createCode(address: string, priv: boolean): Promise<string> {
    const code = randomBytes(18).toString("base64url");
    await d.store.setKv(`tg.code.${code}`, JSON.stringify({ address, private: priv, exp: now() + LINK_TTL_MS } satisfies Code));
    return code;
  }

  /** Unfinished deals the given addresses are part of, one line each. */
  async function openDeals(addresses: string[]): Promise<string[]> {
    const opened = await d.store.events({ contract: "escrow", topic: "deal_opened", limit: 500 });
    const ids = opened.filter((e) => { const v = e.value as Record<string, unknown>; return addresses.includes(String(v.locker)) || addresses.includes(String(v.payer)); }).map((e) => e.dealId!).slice(0, 20);
    const open: string[] = [];
    for (const id of ids) {
      const deal = await d.deal(id).catch(() => null);
      if (deal && deal.state <= 2) open.push(`#${deal.id} ${STATE[deal.state]} · ${formatNaira(deal.nairaKobo)}`);
    }
    return open;
  }

  async function link(chat: string, address: string, priv: boolean) {
    const chats = (await kv.chats(address)).filter((c) => c.chat !== chat);
    const prev = (await kv.chats(address)).find((c) => c.chat === chat);
    chats.push({ chat, private: priv || !!prev?.private });
    await kv.setChats(address, chats.slice(-MAX_CHATS_PER_ADDRESS));
    const addrs = (await kv.addrs(chat)).filter((a) => a !== address);
    addrs.push(address);
    await kv.setAddrs(chat, addrs.slice(-MAX_ADDRESSES_PER_CHAT));
  }

  async function usedBy(code: string): Promise<Used | null> {
    const raw = await d.store.getKv(`tg.used.${code}`);
    return raw ? (JSON.parse(raw) as Used) : null;
  }

  async function unlinkAll(chat: string) {
    for (const a of await kv.addrs(chat)) await kv.setChats(a, (await kv.chats(a)).filter((c) => c.chat !== chat));
    await kv.setAddrs(chat, []);
  }

  /** Recipients of one event: chat id → message (role-specific). */
  async function messagesFor(e: IndexedEvent, cache: Map<string, DealInfo | null>): Promise<Array<{ address: string; text: string }>> {
    const v = (e.value ?? {}) as Record<string, unknown>;
    if (e.contract === "attest") {
      const platform = String(v.platform ?? "");
      const order = String(v.order_id ?? "").slice(0, 8);
      const naira = v.amount_kobo !== undefined ? formatNaira(BigInt(String(v.amount_kobo))) : "";
      if (e.topic === "order_opened") return [{ address: platform, text: `🧾 Order ${order}… opened (${String(v.bank_id ?? "")}, ${naira}). Waiting for the bank alert.` }];
      if (e.topic === "payment_verified") return [{ address: platform, text: `✅ Payment verified on Stellar for order ${order}… (${naira}). You can release.\n${d.net.explorer}/tx/${e.tx}` }];
      if (e.topic === "order_cancelled") return [{ address: platform, text: `↩️ Order ${order}… cancelled.` }];
      return [];
    }
    if (!e.dealId) return [];
    if (e.contract === "arbitration") {
      if (e.topic !== "arbiter_assigned") return [];
      const rule = v.rule_by !== undefined ? ` Rule before ${lagosTime(BigInt(String(v.rule_by)))} (Lagos).` : "";
      return [{ address: String(v.arbiter ?? ""), text: `🧑‍⚖️ You're the arbiter for deal #${e.dealId}.${rule}\n${d.webUrl}/arbiter` }];
    }
    if (e.contract !== "escrow") return [];
    if (!cache.has(e.dealId)) cache.set(e.dealId, await persist("deal lookup", e.dealId, () => d.deal(e.dealId!)));
    const deal = cache.get(e.dealId);
    if (!deal) return [];
    const id = `Deal #${deal.id}`;
    const usdc = `${formatAsset(deal.amount)} ${assetSymbol(d.net, deal.asset)}`;
    const naira = formatNaira(deal.nairaKobo);
    const ref = deal.reference ? ` (ref ${deal.reference})` : "";
    const link = `\n${dealUrl(deal.id)}`;
    const both = (t: string) => [{ address: deal.locker, text: t + link }, { address: deal.payer, text: t + link }];
    switch (e.topic) {
      case "deal_opened":
        return [
          { address: deal.locker, text: `🆕 ${id}: ${usdc} locked. Expect exactly ${naira}${ref} before ${lagosTime(deal.payBy)} (Lagos).${link}` },
          { address: deal.payer, text: `🆕 ${id}: send exactly ${naira}${ref} before ${lagosTime(deal.payBy)} (Lagos). The payment details are on the deal page.${link}` },
        ];
      case "paid_claimed":
        return [
          { address: deal.locker, text: `⚠️ ${id}: the payer proved a debit of ${naira}. If it never reached your account, flag "not received" on the deal page before the window ends.${link}` },
          { address: deal.payer, text: `✅ ${id}: your debit proof is on-chain. If the other side does nothing, you can finalise after the window.${link}` },
        ];
      case "deal_released":
        return [
          { address: deal.payer, text: `✅ ${id}: ${usdc} released to you.${link}` },
          { address: deal.locker, text: `✅ ${id} settled: ${usdc} released after the bank alert was proven on Stellar.${link}` },
        ];
      case "deal_refunded": return both(`↩️ ${id} expired unpaid; the ${assetSymbol(d.net, deal.asset)} went back to the locker.`);
      case "dispute_opened":
        return [
          { address: deal.payer, text: `⚖️ ${id} was flagged "not received". Open the deal to match the bond and add evidence before the deadline, or the locker wins by default.${link}` },
          { address: deal.locker, text: `⚖️ Dispute opened on ${id}. Add your evidence on the deal page.${link}` },
        ];
      case "bond_matched": return both(`⚖️ ${id}: the payer matched the bond. An arbiter will rule.`);
      case "deal_resolved": return both(`🧑‍⚖️ ${id} ruled: the ${Number(v.winner) === 0 ? "payer" : "locker"} wins.`);
      case "late_credit": return both(`✅ ${id}: the late payment was proven, so the dispute closed and both bonds were returned.`);
      default: return [];
    }
  }

  return {
    /** A one-time public link for an address (web app). */
    async createLink(address: string): Promise<string> {
      if (!isAddress(address)) throw new Error("not a Stellar address");
      return createCode(address, false);
    },

    /**
     * What became of a code. Only the page that made the code knows it (144 random bits), so only
     * that page learns that its chat is linked. The chat itself is never revealed.
     */
    async linkState(code: string): Promise<LinkState> {
      const used = await usedBy(code);
      if (used) return (await kv.chats(used.address)).some((c) => c.chat === used.chat) ? "linked" : "expired";
      const raw = await d.store.getKv(`tg.code.${code}`);
      return raw && (JSON.parse(raw) as Code).exp >= now() ? "pending" : "expired";
    },

    /** Disconnect from the web app: the chat stops following that one address. */
    async unlinkCode(code: string): Promise<void> {
      await d.store.setKv(`tg.code.${code}`, "");
      const used = await usedBy(code);
      if (!used) return;
      await kv.setChats(used.address, (await kv.chats(used.address)).filter((c) => c.chat !== used.chat));
      await kv.setAddrs(used.chat, (await kv.addrs(used.chat)).filter((a) => a !== used.address));
    },

    /** A private link, vouched for by the merchant's Teller key (see tellerMessage). */
    async tellerLink(body: { merchant: string; adId: number; ts: number; sig: string }): Promise<string> {
      await verifyTeller("link", body);
      return createCode(body.merchant, true);
    },

    /** A Teller's own alert to its merchant's private chats. Returns how many chats got it. */
    async tellerNotify(body: { merchant: string; adId: number; ts: number; sig: string; text: string }): Promise<number> {
      if (typeof body.text !== "string" || body.text.length === 0 || body.text.length > 1500) throw new Error("text must be 1-1500 characters");
      await verifyTeller("notify", body);
      const replay = `tg.tn.${body.sig}`;
      if (await d.store.getKv(replay)) throw new Error("this notification was already delivered");
      await d.store.setKv(replay, "1");
      let n = 0;
      for (const c of await kv.chats(body.merchant)) if (c.private) { await d.send(c.chat, `🔒 Teller: ${body.text}`); n++; }
      return n;
    },

    /** The bot's reply to a text message. */
    async handleText(chat: string, text: string): Promise<string> {
      const [cmd, arg] = text.trim().split(/\s+/, 2) as [string, string | undefined];
      const command = cmd.split("@")[0]!.toLowerCase();
      if (command === "/start" && arg) {
        const raw = await d.store.getKv(`tg.code.${arg}`);
        if (!raw) return "That link has expired or was already used. Make a new one from the app.";
        await d.store.setKv(`tg.code.${arg}`, ""); // single use
        const c = JSON.parse(raw) as Code;
        if (c.exp < now()) return "That link has expired. Make a new one from the app.";
        await link(chat, c.address, c.private);
        // The page that made the code can now see it was used, and by nobody else's code.
        await d.store.setKv(`tg.used.${arg}`, JSON.stringify({ chat, address: c.address } satisfies Used));
        if (c.private) return `✅ Linked to ${short(c.address)} as its merchant chat. You'll get deal updates and your Teller's own alerts here.`;
        const open = await openDeals([c.address]).catch(() => []);
        return `✅ Linked to ${short(c.address)}. You'll get updates for its deals here. Send /unlink to stop.${open.length ? `\n\nOpen now:\n${open.join("\n")}` : ""}`;
      }
      if (command === "/start" || command === "/help") return HELP;
      if (command === "/unlink") { await unlinkAll(chat); return "Done. This chat no longer gets updates."; }
      if (command === "/deal") {
        if (!arg || !/^\d+$/.test(arg)) return "Usage: /deal <id>";
        const deal = await d.deal(arg).catch(() => null);
        if (!deal) return `No deal #${arg}.`;
        return `Deal #${deal.id}: ${STATE[deal.state] ?? deal.state} · ${formatAsset(deal.amount)} ${assetSymbol(d.net, deal.asset)} · ${formatNaira(deal.nairaKobo)}\n${dealUrl(deal.id)}`;
      }
      if (command === "/deals") {
        const mine = await kv.addrs(chat);
        if (mine.length === 0) return "This chat doesn't follow any address yet. Link it from the app.";
        const open = await openDeals(mine);
        return open.length ? `Open deals:\n${open.join("\n")}` : "No open deals for the addresses this chat follows.";
      }
      return HELP;
    },

    /** Fan-out for each indexed batch: every linked chat of every party hears its own line. */
    async notify(events: IndexedEvent[]): Promise<number> {
      let sent = 0;
      const cache = new Map<string, DealInfo | null>();
      for (const e of events) {
        const seen = new Set<string>();
        for (const m of await messagesFor(e, cache)) {
          if (!m.address) continue;
          for (const c of await kv.chats(m.address)) {
            if (seen.has(c.chat)) continue; // one chat on both sides of a deal hears it once
            seen.add(c.chat);
            if (await persist("send", e.dealId, async () => { await d.send(c.chat, m.text); return true; }, refused)) sent++;
          }
        }
      }
      return sent;
    },

    async linkedChats(address: string): Promise<number> { return (await kv.chats(address)).length; },
  };

  async function verifyTeller(purpose: "link" | "notify", b: { merchant: string; adId: number; ts: number; sig: string; text?: string }) {
    if (!StrKey.isValidEd25519PublicKey(b.merchant) && !StrKey.isValidContract(b.merchant)) throw new Error("merchant must be a Stellar address");
    if (!Number.isInteger(b.adId) || b.adId < 0) throw new Error("adId must be an ad number");
    if (!Number.isInteger(b.ts) || Math.abs(now() / 1000 - b.ts) > TELLER_SKEW_SECS) throw new Error("ts is missing or more than 5 minutes off");
    const ad = await d.ad(b.adId).catch(() => null);
    if (!ad || ad.merchant !== b.merchant) throw new Error("that ad isn't this merchant's");
    if (!ad.tellerSigner) throw new Error("that ad has no Teller key");
    const ok = (() => {
      try { return Keypair.fromPublicKey(ad.tellerSigner).verify(Buffer.from(tellerMessage(purpose, b.merchant, b.adId, b.ts, b.text ?? "")), Buffer.from(b.sig, "base64")); }
      catch { return false; }
    })();
    if (!ok) throw new Error("signature isn't from this ad's Teller key");
  }
}

export type TelegramService = ReturnType<typeof telegramService>;

/** HTTP routes, mounted at /telegram. `allow` rate-limits by IP. */
export function telegramRoutes(tg: TelegramService, bot: () => string | null, allow: (key: string) => { ok: boolean; retryAfter: number }, ip: (c: { req: { header(n: string): string | undefined } }) => string) {
  const r = new Hono();
  const url = (code: string) => `https://t.me/${bot()}?start=${code}`;
  const limited = (c: { req: { header(n: string): string | undefined } }) => !allow(ip(c)).ok;
  r.get("/", (c) => c.json({ bot: bot(), enabled: !!bot() }));
  r.get("/status/:address", async (c) => c.json({ linkedChats: await tg.linkedChats(c.req.param("address")) }));
  r.post("/link", async (c) => {
    if (!bot()) return c.json({ error: "Telegram updates aren't enabled on this server." }, 503);
    if (limited(c)) return c.json({ error: "Too many link requests. Try again in a minute." }, 429);
    const body = (await c.req.json().catch(() => ({}))) as { address?: string };
    if (!body.address || !isAddress(body.address)) return c.json({ error: "Connect a Stellar wallet first." }, 400);
    const code = await tg.createLink(body.address);
    // `appUrl` opens the Telegram app itself: some networks block the t.me website.
    return c.json({ url: url(code), appUrl: `tg://resolve?domain=${bot()}&start=${code}`, code, bot: bot(), expiresInSecs: LINK_TTL_MS / 1000 });
  });
  const isCode = (s: string) => /^[\w-]{24}$/.test(s);
  r.get("/link/:code", async (c) => {
    const code = c.req.param("code");
    return c.json({ state: isCode(code) ? await tg.linkState(code) : "expired" });
  });
  r.post("/link/:code/unlink", async (c) => {
    const code = c.req.param("code");
    if (isCode(code)) await tg.unlinkCode(code);
    return c.json({ state: "expired" });
  });
  r.post("/teller/link", async (c) => {
    if (!bot()) return c.json({ error: "Telegram updates aren't enabled on this server." }, 503);
    if (limited(c)) return c.json({ error: "Too many requests." }, 429);
    try { return c.json({ url: url(await tg.tellerLink(await c.req.json())) }); }
    catch (e) { return c.json({ error: (e as Error).message }, 400); }
  });
  r.post("/teller/notify", async (c) => {
    if (!bot()) return c.json({ error: "Telegram updates aren't enabled on this server." }, 503);
    if (limited(c)) return c.json({ error: "Too many requests." }, 429);
    try { return c.json({ delivered: await tg.tellerNotify(await c.req.json()) }); }
    catch (e) { return c.json({ error: (e as Error).message }, 400); }
  });
  return r;
}
