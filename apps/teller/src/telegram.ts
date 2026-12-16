import { Bot } from "grammy";
import { handleMessage, jobNotification, type Assistant, type ChatConfig, type ChatReadModel } from "./chat";
import type { Teller } from "./teller";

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
  log: (msg: string, data?: Record<string, unknown>) => void;
}) {
  const bot = new Bot(opts.token);
  bot.on("message:text", async (ctx) => {
    const reply = await handleMessage(ctx.message.text, String(ctx.chat.id), opts.read, opts.cfg, opts.assistant);
    await ctx.reply(reply, { link_preview_options: { is_disabled: true } });
  });
  bot.catch((e) => opts.log("telegram error", { error: String(e.error).slice(0, 200) }));
  opts.teller.on("done", (_id: string, job) => {
    void bot.api.sendMessage(opts.cfg.merchantChatId, jobNotification(job, opts.cfg.explorerTx)).catch((e) => opts.log("telegram send failed", { error: String(e).slice(0, 200) }));
  });
  void bot.start({ onStart: (me) => opts.log("telegram bot up", { bot: me.username }) });
  return { stop: () => bot.stop() };
}
