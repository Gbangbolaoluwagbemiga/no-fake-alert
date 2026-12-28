import { Bot } from "grammy";
import { decodeReference, reader, type NfaNetwork } from "@nofakealert/sdk";
import type { Store } from "./store";
import { EML_REPLY, PHOTO_REPLY, telegramService } from "./telegram";
import { errMsg } from "./err";

/**
 * Runs the shared bot by long polling (the API is one instance, so one poller). The token is
 * read from env and never logged. Messages carry only on-chain facts and links (telegram.ts).
 */
export function startTelegram(o: { token: string; net: NfaNetwork; store: Store; webUrl: string; log: (m: string, d?: Record<string, unknown>) => void }) {
  const bot = new Bot(o.token);
  const read = reader(o.net);
  let username: string | null = null;
  const service = telegramService({
    net: o.net,
    store: o.store,
    webUrl: o.webUrl,
    log: o.log,
    async deal(id) {
      const d = await read.deal(BigInt(id));
      return {
        id: d.id.toString(), locker: d.locker, payer: d.payer, amount: BigInt(d.amount), nairaKobo: BigInt(d.naira_kobo), asset: d.asset,
        state: Number(d.state), payBy: BigInt(d.pay_by), reference: decodeReference(d.reference) ?? null,
      };
    },
    async ad(id) {
      const a = await read.ad(id);
      return { merchant: a.merchant, tellerSigner: a.teller_signer ?? null };
    },
    async send(chat, text) { await bot.api.sendMessage(chat, text, { link_preview_options: { is_disabled: true } }); },
  });
  bot.on("message:text", async (ctx) => { await ctx.reply(await service.handleText(String(ctx.chat.id), ctx.message.text), { link_preview_options: { is_disabled: true } }); });
  bot.on("message:document", (ctx) => ctx.reply(EML_REPLY));
  bot.on("message:photo", (ctx) => ctx.reply(PHOTO_REPLY));
  bot.catch((e) => o.log("telegram error", { error: String(e.error).slice(0, 200) }));
  void bot.start({ onStart: (me) => { username = me.username ?? null; o.log("telegram bot up", { bot: me.username }); } })
    .catch((e) => o.log("telegram bot stopped", { error: errMsg(e) }));
  return { service, bot: () => username };
}
