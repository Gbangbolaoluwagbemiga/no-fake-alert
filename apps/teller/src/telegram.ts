import { Bot } from "grammy";
import { handleMessage, jobNotification, type Assistant, type ChatConfig, type ChatReadModel } from "./chat";
import type { Teller } from "./teller";
import { SCREENSHOT_REPLY, screenUpload, submitEml } from "./telegram-eml";
import { errMsg } from "./err";

/**
 * Telegram transport for Teller: pings the merchant when an alert is released, rejected or
 * held, and answers commands and questions. Long polling, so it runs on a laptop behind NAT.
 * The bot token is read from env and never logged.
 */
export function startTelegram(opts: {
  token: string;
  teller: Teller;
  read: ChatReadModel;
  cfg: ChatConfig;
  assistant: Assistant | null;
  /** Opt-in: accept alerts forwarded as .eml files (see telegram-eml.ts for the trade-off). */
  acceptEml: boolean;
  log: (msg: string, data?: Record<string, unknown>) => void;
}) {
  const bot = new Bot(opts.token);
  bot.on("message:text", async (ctx) => {
    const reply = await handleMessage(ctx.message.text, String(ctx.chat.id), opts.read, opts.cfg, opts.assistant);
    await ctx.reply(reply, { link_preview_options: { is_disabled: true } });
  });
  bot.on("message:document", async (ctx) => {
    const d = ctx.message.document;
    const chatId = String(ctx.chat.id);
    const s = screenUpload({ chatId, fileName: d.file_name, mimeType: d.mime_type, fileSize: d.file_size }, { enabled: opts.acceptEml, merchantChatId: opts.cfg.merchantChatId });
    if (!s.accept) return void (await ctx.reply(s.reply));
    // The download URL embeds the bot token: never log it or the response.
    const file = await ctx.getFile();
    const res = await fetch(`https://api.telegram.org/file/bot${opts.token}/${file.file_path}`);
    if (!res.ok) return void (await ctx.reply("Couldn't download that file from Telegram. Try again."));
    const reply = submitEml(new Uint8Array(await res.arrayBuffer()), (eml) => opts.teller.submit(eml));
    opts.log("telegram eml received", { bytes: d.file_size });
    await ctx.reply(reply);
  });
  bot.on("message:photo", (ctx) => ctx.reply(SCREENSHOT_REPLY));
  bot.catch((e) => opts.log("telegram error", { error: String(e.error).slice(0, 200) }));
  opts.teller.on("done", (_id: string, job) => {
    if (job.retryInMs !== undefined) return;
    void bot.api.sendMessage(opts.cfg.merchantChatId, jobNotification(job, opts.cfg.explorerTx)).catch((e) => opts.log("telegram send failed", { error: errMsg(e, 200) }));
  });
  void bot.start({ onStart: (me) => opts.log("telegram bot up", { bot: me.username }) });
  return { stop: () => bot.stop() };
}
