/**
 * Opt-in inbox source: the merchant forwards a bank alert to the bot as an .eml file.
 *
 * Privacy trade-off (why it is off by default): the email passes through Telegram's servers
 * on its way here. Every other inbox source keeps it on the merchant's machine. Proving still
 * happens locally, and the email is handed straight to the pipeline: it is never written to
 * disk by this path and never logged.
 *
 * A screenshot is answered with why it can't be proven: only the bank's DKIM signature can.
 */

/** Alerts are a few KB to ~100 KB; anything far larger is not a bank alert. */
export const MAX_EML_BYTES = 512 * 1024;

export interface EmlUploadConfig {
  enabled: boolean;
  merchantChatId: string;
}

export interface Upload {
  chatId: string;
  fileName?: string;
  mimeType?: string;
  fileSize?: number;
}

export const SCREENSHOT_REPLY =
  "📷 A screenshot can't be proven: anyone can edit one in a minute (that is the fake-alert scam). " +
  "Only the bank's signed alert email can. In Gmail: open the alert → ⋮ → Download message, then send me the .eml file.";

export const DISABLED_REPLY =
  "Forwarding alerts to this bot is off. It is opt-in because the email passes through Telegram's servers; " +
  "Teller's inbox or folder watcher keeps it on your machine. To turn it on, set TELEGRAM_ACCEPT_EML=true in Teller's .env and restart Teller.";

export const NOT_MERCHANT_REPLY = "Only the merchant's own chat can submit alerts to this Teller.";

const isEml = (u: Upload) => /\.eml$/i.test(u.fileName ?? "") || u.mimeType === "message/rfc822";

/**
 * Decides what to do with an uploaded document. Returns a reply, plus `accept: true` when the
 * caller should download it and pass the text to `submitEml`.
 */
export function screenUpload(u: Upload, cfg: EmlUploadConfig): { accept: boolean; reply: string } {
  if (u.chatId !== cfg.merchantChatId) return { accept: false, reply: NOT_MERCHANT_REPLY };
  if (!isEml(u)) {
    if (/^image\//.test(u.mimeType ?? "") || /\.(png|jpe?g|webp|heic|pdf)$/i.test(u.fileName ?? "")) return { accept: false, reply: SCREENSHOT_REPLY };
    return { accept: false, reply: "Send the alert as an .eml file (Gmail: ⋮ → Download message)." };
  }
  if (!cfg.enabled) return { accept: false, reply: DISABLED_REPLY };
  if ((u.fileSize ?? 0) > MAX_EML_BYTES) return { accept: false, reply: "That file is too large to be a bank alert (limit 512 KB)." };
  return { accept: true, reply: "" };
}

/**
 * Checks the downloaded bytes look like a signed email, then submits. The pipeline does the
 * real checks (DKIM, registry, amount, recipient); this only gives a fast, clear answer.
 */
export function submitEml(bytes: Uint8Array, submit: (eml: string) => string): string {
  if (bytes.byteLength > MAX_EML_BYTES) return "That file is too large to be a bank alert (limit 512 KB).";
  const eml = new TextDecoder("utf-8").decode(bytes);
  if (!/^dkim-signature:/im.test(eml)) return "🚫 That email has no DKIM signature, so it can't be proven. Download the original alert from your bank's sender, not a forward or a printout.";
  const job = submit(eml);
  return `📨 Got it (job ${job.slice(0, 8)}). Proving on this machine now; I'll message you the result.`;
}
