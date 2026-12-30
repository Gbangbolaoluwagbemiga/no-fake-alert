#!/usr/bin/env tsx
/**
 * Runs Teller on the merchant's own machine, watching a folder of .eml files (a mail rule,
 * a forwarding script or TESTBANK can drop alerts there).
 *
 *   TELLER_SECRET=... MERCHANT_ADDRESS=G... AD_IDS=0 ALERT_ADDRESS=me@example.com \
 *   TO_SALT=0x... pnpm --filter @nofakealert/teller start
 *
 * Holds only the scoped teller key. Health: GET http://localhost:$PORT/healthz
 */
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { z } from "zod";
import type { CompiledCircuit } from "@noir-lang/noir_js";
import { GTBANK_CREDIT, TESTBANK_CREDIT } from "@nofakealert/bank-templates";
import { commitments, initHasher } from "@nofakealert/prover";
import { reader, TESTNET, txUrl } from "@nofakealert/sdk";
import { rpcChain } from "./chain";
import { nativeProver } from "./prover";
import { RETRY_MS, Teller } from "./teller";
import { watchInbox } from "./inbox";
import { fileSpool } from "./spool";
import { watchImap } from "./imap";
import { watchGmail } from "./gmail";
import { startTelegram } from "./telegram";
import { sharedBot } from "./shared-bot";
import { jobNotification } from "./chat";
import { Keypair } from "@stellar/stellar-sdk";
import { startWhatsApp } from "./whatsapp";
import { groqAssistant } from "./assistant";
import { parseAdIds } from "./ad-ids";
import { MAX_ALERT_BYTES, bearerOf, jobTag, linkAccess, pathOf, readBody, tokenMatches } from "./link-access";
import { errMsg } from "./err";

const root = resolve(import.meta.dirname, "../../..");

const Env = z.object({
  TELLER_SECRET: z.string().regex(/^S[A-Z2-7]{55}$/, "TELLER_SECRET must be a Stellar secret key (the scoped teller key, never the merchant's)"),
  MERCHANT_ADDRESS: z.string().regex(/^[GC][A-Z2-7]{55}$/),
  /** Comma-separated escrow ad ids; empty for a merchant who only serves platform orders (nfa-attest). */
  AD_IDS: z.string().default("").transform(parseAdIds),
  ALERT_ADDRESS: z.string().email(),
  TO_SALT: z.string().transform((s) => BigInt(s)),
  NAME_SALT: z.string().default("0").transform((s) => BigInt(s)),
  /**
   * Any-platform mode: also prove payments for this merchant's orders on every P2P platform
   * that uses nfa-attest. Set ACCOUNT_LAST4 (the digits platforms put in their orders) to turn it on.
   */
  ACCOUNT_LAST4: z.coerce.number().int().min(0).max(9999).optional(),
  INBOX_DIR: z.string().default(join(root, "teller-inbox")),
  /** Alerts Teller hasn't finished with, kept across restarts. Default: INBOX_DIR/.queue. In the cloud, point it at a mounted volume. */
  QUEUE_DIR: z.string().optional(),
  /**
   * Which bank's alerts this merchant receives. TESTBANK (default) is the fictional demo bank;
   * GTBANK proves real GTBank alerts (body proof, docs/BANKS.md) with GTBank's public DKIM key.
   */
  BANK: z.enum(["TESTBANK", "GTBANK"]).default("TESTBANK"),
  CIRCUIT_PATH: z.string().optional(),
  BANK_KEY_PEM: z.string().optional(),
  BB_PATH: z.string().optional(),
  PORT: z.coerce.number().default(8788),
  HEARTBEAT_SECS: z.coerce.number().default(600),
  /** Optional Telegram: the bot token and the merchant's own chat id (the only chat allowed merchant commands). */
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TELEGRAM_CHAT_ID: z.string().optional(),
  /** Shared-bot mode: NFA's API (its shared Telegram bot) instead of a bot of your own. Needs AD_IDS. */
  NFA_API_URL: z.string().url().optional(),
  /**
   * A cloud-deployed Teller can't be reached from localhost: with this set (24+ random
   * characters), GET /telegram-link?token=<it> also returns a fresh private-chat link, and
   * POST /inbox (Authorization: Bearer <it>) accepts an alert over HTTP.
   */
  TELLER_LINK_TOKEN: z.string().min(24, "TELLER_LINK_TOKEN must be at least 24 random characters").optional(),
  /** Opt-in: the email passes through Telegram's servers. Off unless exactly "true". */
  TELEGRAM_ACCEPT_EML: z.string().default("false").transform((v) => v === "true"),
  /** Optional free-form chat replies (src/assistant.ts). The model gets no tools and no signer. */
  GROQ_API_KEY: z.string().min(1).optional(),
  // WhatsApp Cloud API (Meta). All five, or none.
  WHATSAPP_TOKEN: z.string().optional(),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
  WHATSAPP_MERCHANT_NUMBER: z.string().regex(/^\d{8,15}$/, "international format, digits only, e.g. 2348012345678").optional(),
  WHATSAPP_VERIFY_TOKEN: z.string().optional(),
  WHATSAPP_APP_SECRET: z.string().optional(),
  DASHBOARD_URL: z.string().default("https://no-fake-alert.vercel.app/merchant"),
  /** Optional IMAP source (an app password; ideally a mailbox used only for bank alerts). */
  IMAP_HOST: z.string().optional(),
  IMAP_PORT: z.coerce.number().default(993),
  IMAP_SECURE: z.enum(["true", "false"]).default("true").transform((v) => v === "true"),
  IMAP_USER: z.string().optional(),
  IMAP_PASS: z.string().optional(),
  IMAP_MAILBOX: z.string().default("INBOX"),
  /** Comma-separated bank sender addresses or domains. Teller never fetches other mail. */
  IMAP_FROM: z.string().default("alerts@testbank.nfa").transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean)),
  IMAP_POLL_SECS: z.coerce.number().default(30),
  // Gmail API, read-only scope (an alternative to IMAP): OAuth client + refresh token for the merchant's own account.
  GMAIL_CLIENT_ID: z.string().optional(),
  GMAIL_CLIENT_SECRET: z.string().optional(),
  GMAIL_REFRESH_TOKEN: z.string().optional(),
  GMAIL_FROM: z.string().default("alerts@testbank.nfa").transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean)),
  GMAIL_POLL_SECS: z.coerce.number().default(30),
}).refine((e) => !e.IMAP_HOST || (e.IMAP_USER && e.IMAP_PASS), { message: "IMAP_HOST needs IMAP_USER and IMAP_PASS (an app password)" })
  .refine((e) => {
    const wa = [e.WHATSAPP_TOKEN, e.WHATSAPP_PHONE_NUMBER_ID, e.WHATSAPP_MERCHANT_NUMBER, e.WHATSAPP_VERIFY_TOKEN, e.WHATSAPP_APP_SECRET];
    return wa.every(Boolean) || !wa.some(Boolean);
  }, { message: "WhatsApp needs all of WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_MERCHANT_NUMBER, WHATSAPP_VERIFY_TOKEN and WHATSAPP_APP_SECRET" });
const parsed = Env.safeParse(process.env);
if (!parsed.success) {
  // Names and messages only: values (secrets) are never printed.
  for (const i of parsed.error.issues) console.error(`config: ${i.path.join(".")}: ${i.message}`);
  process.exit(1);
}
const env = parsed.data;
const BANKS = {
  TESTBANK: { template: TESTBANK_CREDIT, circuitId: TESTNET.circuits.testbankCredit, circuit: "circuits/target/testbank_credit.json", key: "fixtures/testbank/keys/nfa2026.public.pem" },
  GTBANK: { template: GTBANK_CREDIT, circuitId: TESTNET.circuits.gtbankCredit, circuit: "circuits/target/gtbank_credit.json", key: "fixtures/banks/gtbank.com-mail4.public.pem" },
} as const;
const bank = BANKS[env.BANK];
const log = (msg: string, data: Record<string, unknown> = {}) => console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...data }));

await initHasher();
const chain = rpcChain(TESTNET, env.MERCHANT_ADDRESS, env.TELLER_SECRET, env.ACCOUNT_LAST4 === undefined ? undefined : {
  bankId: bank.template.bankId,
  emailHash: Buffer.from(commitments.toAddress(env.ALERT_ADDRESS, env.TO_SALT).toString(16).padStart(64, "0"), "hex"),
  last4: env.ACCOUNT_LAST4,
});
const teller = new Teller(
  {
    template: bank.template,
    circuitId: bank.circuitId,
    circuit: JSON.parse(readFileSync(env.CIRCUIT_PATH ?? join(root, bank.circuit), "utf8")) as CompiledCircuit,
    bankPublicKeyPem: readFileSync(env.BANK_KEY_PEM ?? join(root, bank.key), "utf8"),
    alertAddress: env.ALERT_ADDRESS,
    salts: { to: env.TO_SALT, name: env.NAME_SALT },
  },
  chain,
  nativeProver(env.BB_PATH),
  log,
  { spool: fileSpool(env.QUEUE_DIR ?? join(env.INBOX_DIR, ".queue")), retryMs: RETRY_MS },
);
teller.startHeartbeat(() => env.AD_IDS, env.HEARTBEAT_SECS);
// T25/T53: heartbeats make the escrow treat this Teller as live, which starts the payer's default
// timer, so the same Teller must flag a debit claim that no credit settled.
teller.startAutoFlag(() => chain.paidClaimedDeals(env.AD_IDS), 60);

teller.resume();
watchInbox(env.INBOX_DIR, (eml) => teller.submit(eml));
if (env.IMAP_HOST && env.IMAP_USER && env.IMAP_PASS) {
  await watchImap(
    { host: env.IMAP_HOST, port: env.IMAP_PORT, secure: env.IMAP_SECURE, user: env.IMAP_USER, pass: env.IMAP_PASS, mailbox: env.IMAP_MAILBOX, from: env.IMAP_FROM, pollSecs: env.IMAP_POLL_SECS },
    (eml, id) => log("imap alert", { id, job: teller.submitOnce(eml) ?? "already handled" }),
    log,
  );
}

const read = reader(TESTNET);
// The LLM is optional and read-only; without GROQ_API_KEY the bots answer commands only.
const llm = env.GROQ_API_KEY ? groqAssistant(env.GROQ_API_KEY) : null;
const readModel = {
  merchant: env.MERCHANT_ADDRESS,
  metrics: () => teller.metrics,
  recentJobs: () => [...teller.jobs.values()],
  deal: (id: bigint) => read.deal(id),
  merchantDeals: async () => (await read.recentDeals(100)).filter((d) => d.merchant === env.MERCHANT_ADDRESS),
  reputation: () => read.reputation(env.MERCHANT_ADDRESS),
};
if (env.GMAIL_CLIENT_ID && env.GMAIL_CLIENT_SECRET && env.GMAIL_REFRESH_TOKEN) {
  watchGmail(
    { clientId: env.GMAIL_CLIENT_ID, clientSecret: env.GMAIL_CLIENT_SECRET, refreshToken: env.GMAIL_REFRESH_TOKEN, from: env.GMAIL_FROM, pollSecs: env.GMAIL_POLL_SECS },
    (eml, id) => log("gmail alert", { id, job: teller.submitOnce(eml) ?? "already handled" }),
    log,
  );
}
if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
  startTelegram({
    token: env.TELEGRAM_BOT_TOKEN,
    teller,
    log,
    assistant: llm,
    acceptEml: env.TELEGRAM_ACCEPT_EML,
    cfg: { merchantChatId: env.TELEGRAM_CHAT_ID, dashboardUrl: env.DASHBOARD_URL, explorerTx: (h) => txUrl(TESTNET, h) },
    read: readModel,
  });
}
// Shared-bot mode: no bot of our own. Teller's own alerts (held, rejected, failed, verified
// orders) go to the merchant's private chat through the API, signed with the Teller key.
// Releases aren't sent from here: the shared bot announces them from the chain itself.
const shared = !env.TELEGRAM_BOT_TOKEN && env.NFA_API_URL && env.AD_IDS.length > 0
  ? sharedBot({ apiUrl: env.NFA_API_URL, merchant: env.MERCHANT_ADDRESS, adId: env.AD_IDS[0]!, key: Keypair.fromSecret(env.TELLER_SECRET) })
  : null;
if (shared) {
  teller.on("done", (_id: string, job) => {
    if (job.outcome === "released" || job.retryInMs !== undefined) return;
    shared.notify(jobNotification(job, (h) => txUrl(TESTNET, h))).catch((e) => log("shared bot notify failed", { error: errMsg(e, 200) }));
  });
  shared.link()
    .then((url) => log("open this once to make it your private Telegram chat (one use, 10 min; GET /telegram-link for a new one)", { url }))
    .catch((e) => log("shared bot link failed", { error: errMsg(e, 200) }));
}
const whatsapp = env.WHATSAPP_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID && env.WHATSAPP_MERCHANT_NUMBER && env.WHATSAPP_VERIFY_TOKEN && env.WHATSAPP_APP_SECRET
  ? startWhatsApp({
    cfg: { token: env.WHATSAPP_TOKEN, phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID, merchantNumber: env.WHATSAPP_MERCHANT_NUMBER, verifyToken: env.WHATSAPP_VERIFY_TOKEN, appSecret: env.WHATSAPP_APP_SECRET },
    teller,
    read: readModel,
    chat: { dashboardUrl: env.DASHBOARD_URL, explorerTx: (h) => txUrl(TESTNET, h) },
    assistant: llm,
    log,
  })
  : null;

createServer((req, res) => {
  if (whatsapp && req.url?.startsWith("/whatsapp")) {
    void whatsapp.handle(req, res);
  } else if (pathOf(req.url) === "/telegram-link" && shared && linkAccess({ url: req.url ?? "/", remoteAddress: req.socket.remoteAddress }, env.TELLER_LINK_TOKEN)) {
    // A fresh private-chat link: from this machine, or with TELLER_LINK_TOKEN on a cloud Teller.
    // A browser is sent straight to Telegram; curl gets JSON.
    const browser = /text\/html/.test(req.headers.accept ?? "");
    shared.link().then((url) => {
      if (browser) res.writeHead(302, { location: url, "cache-control": "no-store" }).end();
      else { res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify({ url })); }
    }, (e) => { res.writeHead(502, { "content-type": "application/json" }); res.end(JSON.stringify({ error: errMsg(e, 200) })); });
  } else if (pathOf(req.url) === "/inbox" || pathOf(req.url) === "/jobs") {
    // The HTTP inbox: a cloud Teller has no folder to drop alerts in, so TestBank (or the merchant's
    // own tooling) can POST an alert here with TELLER_LINK_TOKEN as a bearer token. The token only
    // gets an email into the same deterministic pipeline: DKIM, registry and proof checks still
    // decide everything, so a forged email posted here is rejected like any other (T3, T32).
    const origin = env.DASHBOARD_URL ? new URL(env.DASHBOARD_URL).origin : "";
    const cors = { "access-control-allow-origin": origin, "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "GET, POST", vary: "origin" };
    const json = (code: number, body: unknown) => { res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store", ...cors }); res.end(JSON.stringify(body)); };
    if (req.method === "OPTIONS") { res.writeHead(204, cors).end(); return; }
    if (!tokenMatches(bearerOf(req.headers.authorization), env.TELLER_LINK_TOKEN)) { json(404, { error: "not found" }); return; }
    const q = new URL(req.url ?? "/", "http://teller").searchParams;
    const deal = jobTag(q.get("deal"));
    if (pathOf(req.url) === "/jobs" && req.method === "GET") {
      if (!deal) { json(400, { error: "?deal=<id> is required" }); return; }
      json(200, { jobs: teller.jobsForDeal(deal).map((j) => ({ id: j.id, outcome: j.outcome, done: j.steps.some((s) => ["submitted", "held", "rejected", "failed"].includes(s.step)), tx: j.tx, steps: j.steps })) });
    } else if (pathOf(req.url) === "/inbox" && req.method === "POST") {
      void readBody(req).then((eml) => {
        if (eml === null) return json(413, { error: `An alert is at most ${MAX_ALERT_BYTES / 1024} KiB.` });
        if (!/^dkim-signature:/im.test(eml)) return json(400, { error: "That isn't a signed email (no DKIM-Signature header)." });
        const jobId = teller.submit(eml, deal ? { dealId: deal, tampered: q.get("tampered") === "1" } : undefined);
        log("http inbox alert", { job: jobId, deal: deal ?? null });
        json(202, { jobId });
      }, () => json(400, { error: "couldn't read the alert" }));
    } else json(405, { error: "method not allowed" });
  } else if (pathOf(req.url) === "/healthz") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, teller: chain.tellerAddress, merchant: env.MERCHANT_ADDRESS, metrics: teller.metrics, unfinished: teller.unfinished }));
  } else {
    res.writeHead(404).end();
  }
}).listen(env.PORT, () => log("teller up", { teller: chain.tellerAddress, inbox: env.INBOX_DIR, port: env.PORT }));
