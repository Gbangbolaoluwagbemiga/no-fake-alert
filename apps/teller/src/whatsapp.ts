import { createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { handleMessage, jobNotification, type Assistant, type ChatConfig, type ChatReadModel } from "./chat";
import type { Teller } from "./teller";
import { errMsg } from "./err";

/**
 * WhatsApp transport for Teller, on Meta's WhatsApp Cloud API: the same commands, questions
 * and release pings as Telegram. Outbound messages work from any machine. Inbound messages
 * arrive by webhook, so they need a public HTTPS URL (a tunnel to Teller's port, or a
 * hosted Teller). Tokens are read from env and never logged.
 *
 * Meta only delivers free-form text inside the 24-hour window after the merchant last wrote
 * to the business number; outside it, a pre-approved template is required. Teller sends
 * text, so the merchant should message the number once a day (any message, e.g. "/today").
 */
export interface WhatsAppConfig {
  token: string;
  phoneNumberId: string;
  /** The merchant's own number in international format without "+", e.g. 2348012345678. */
  merchantNumber: string;
  /** Token Meta echoes when verifying the webhook (chosen by the merchant). */
  verifyToken: string;
  /** App secret, used to check X-Hub-Signature-256 on every webhook call. */
  appSecret: string;
  apiVersion?: string;
}

type Fetch = typeof fetch;

export function whatsappClient(cfg: Pick<WhatsAppConfig, "token" | "phoneNumberId" | "apiVersion">, fetchImpl: Fetch = fetch) {
  const url = `https://graph.facebook.com/${cfg.apiVersion ?? "v21.0"}/${cfg.phoneNumberId}/messages`;
  return {
    async send(to: string, body: string) {
      const r = await fetchImpl(url, {
        method: "POST",
        headers: { authorization: `Bearer ${cfg.token}`, "content-type": "application/json" },
        body: JSON.stringify({ messaging_product: "whatsapp", to, type: "text", text: { preview_url: false, body: body.slice(0, 4096) } }),
      });
      if (!r.ok) throw new Error(`WhatsApp send failed: ${r.status} ${(await r.text()).slice(0, 200)}`);
    },
  };
}

/** True if `signature` (the X-Hub-Signature-256 header) is the HMAC-SHA256 of `raw` under the app secret. */
export function validSignature(raw: Buffer, signature: string | undefined, appSecret: string) {
  if (!signature?.startsWith("sha256=")) return false;
  const want = Buffer.from(createHmac("sha256", appSecret).update(raw).digest("hex"));
  const got = Buffer.from(signature.slice(7));
  return want.length === got.length && timingSafeEqual(want, got);
}

/** Text messages in a webhook payload, as [sender, text] pairs. Other message types are ignored. */
export function textMessages(payload: unknown): Array<{ from: string; text: string }> {
  const out: Array<{ from: string; text: string }> = [];
  const entries = (payload as { entry?: Array<{ changes?: Array<{ value?: { messages?: Array<{ from?: string; type?: string; text?: { body?: string } }> } }> }> })?.entry ?? [];
  for (const e of entries)
    for (const c of e.changes ?? [])
      for (const m of c.value?.messages ?? [])
        if (m.type === "text" && m.from && m.text?.body) out.push({ from: m.from, text: m.text.body });
  return out;
}

async function readBody(req: IncomingMessage, limit = 256 * 1024): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > limit) throw new Error("payload too large");
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks);
}

export function startWhatsApp(opts: {
  cfg: WhatsAppConfig;
  teller: Teller;
  read: ChatReadModel;
  chat: Omit<ChatConfig, "merchantChatId">;
  assistant: Assistant | null;
  log: (msg: string, data?: Record<string, unknown>) => void;
  fetchImpl?: Fetch;
}) {
  const wa = whatsappClient(opts.cfg, opts.fetchImpl);
  const chatCfg: ChatConfig = { ...opts.chat, merchantChatId: opts.cfg.merchantNumber };
  opts.teller.on("done", (_id: string, job) => {
    if (job.retryInMs !== undefined) return;
    wa.send(opts.cfg.merchantNumber, jobNotification(job, opts.chat.explorerTx)).catch((e) => opts.log("whatsapp send failed", { error: errMsg(e, 200) }));
  });

  /** Handles GET (Meta's verification handshake) and POST (messages) on the webhook path. */
  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? "/", "http://teller");
    if (req.method === "GET") {
      const ok = url.searchParams.get("hub.mode") === "subscribe" && url.searchParams.get("hub.verify_token") === opts.cfg.verifyToken;
      res.writeHead(ok ? 200 : 403, { "content-type": "text/plain" }).end(ok ? url.searchParams.get("hub.challenge") ?? "" : "forbidden");
      return;
    }
    if (req.method !== "POST") return void res.writeHead(405).end();
    let raw: Buffer;
    try { raw = await readBody(req); } catch { return void res.writeHead(413).end(); }
    if (!validSignature(raw, req.headers["x-hub-signature-256"] as string | undefined, opts.cfg.appSecret)) {
      opts.log("whatsapp webhook rejected: bad signature");
      return void res.writeHead(401).end();
    }
    res.writeHead(200).end(); // acknowledge fast; Meta retries slow webhooks
    let payload: unknown;
    try { payload = JSON.parse(raw.toString("utf8")); } catch { return; }
    for (const m of textMessages(payload)) {
      try {
        const reply = await handleMessage(m.text, m.from, opts.read, chatCfg, opts.assistant);
        await wa.send(m.from, reply);
      } catch (e) {
        opts.log("whatsapp reply failed", { error: errMsg(e, 200) });
      }
    }
  }

  opts.log("whatsapp ready", { phoneNumberId: opts.cfg.phoneNumberId });
  return { handle, send: wa.send };
}
