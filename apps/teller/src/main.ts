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
import { TESTBANK_CREDIT } from "@nofakealert/bank-templates";
import { initHasher } from "@nofakealert/prover";
import { reader, TESTNET, txUrl } from "@nofakealert/sdk";
import { rpcChain } from "./chain";
import { nativeProver } from "./prover";
import { Teller } from "./teller";
import { watchInbox } from "./inbox";
import { startTelegram } from "./telegram";
import { claudeAssistant } from "./assistant";

const root = resolve(import.meta.dirname, "../../..");
const Env = z.object({
  TELLER_SECRET: z.string().regex(/^S[A-Z2-7]{55}$/, "TELLER_SECRET must be a Stellar secret key (the scoped teller key, never the merchant's)"),
  MERCHANT_ADDRESS: z.string().regex(/^[GC][A-Z2-7]{55}$/),
  AD_IDS: z.string().transform((s) => s.split(",").map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n >= 0)),
  ALERT_ADDRESS: z.string().email(),
  TO_SALT: z.string().transform((s) => BigInt(s)),
  NAME_SALT: z.string().default("0").transform((s) => BigInt(s)),
  INBOX_DIR: z.string().default(join(root, "teller-inbox")),
  CIRCUIT_PATH: z.string().default(join(root, "circuits/target/testbank_credit.json")),
  BANK_KEY_PEM: z.string().default(join(root, "fixtures/testbank/keys/nfa2026.public.pem")),
  BB_PATH: z.string().optional(),
  PORT: z.coerce.number().default(8788),
  HEARTBEAT_SECS: z.coerce.number().default(600),
  /** Optional Telegram: the bot token and the merchant's own chat id (the only chat allowed merchant commands). */
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TELEGRAM_CHAT_ID: z.string().optional(),
  DASHBOARD_URL: z.string().default("https://no-fake-alert.vercel.app/merchant"),
});
const parsed = Env.safeParse(process.env);
if (!parsed.success) {
  // Names and messages only: values (secrets) are never printed.
  for (const i of parsed.error.issues) console.error(`config: ${i.path.join(".")}: ${i.message}`);
  process.exit(1);
}
const env = parsed.data;
const log = (msg: string, data: Record<string, unknown> = {}) => console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...data }));

await initHasher();
const chain = rpcChain(TESTNET, env.MERCHANT_ADDRESS, env.TELLER_SECRET);
const teller = new Teller(
  {
    template: TESTBANK_CREDIT,
    circuitId: TESTNET.circuits.testbankCredit,
    circuit: JSON.parse(readFileSync(env.CIRCUIT_PATH, "utf8")) as CompiledCircuit,
    bankPublicKeyPem: readFileSync(env.BANK_KEY_PEM, "utf8"),
    alertAddress: env.ALERT_ADDRESS,
    salts: { to: env.TO_SALT, name: env.NAME_SALT },
  },
  chain,
  nativeProver(env.BB_PATH),
  log,
);
teller.startHeartbeat(() => env.AD_IDS, env.HEARTBEAT_SECS);

watchInbox(env.INBOX_DIR, (eml) => teller.submit(eml));

if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
  const read = reader(TESTNET);
  // The LLM is optional and read-only; without ANTHROPIC_API_KEY (or an `ant auth login` profile) the bot answers commands only.
  const llm = process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_PROFILE ? claudeAssistant() : null;
  startTelegram({
    token: env.TELEGRAM_BOT_TOKEN,
    teller,
    log,
    assistant: llm,
    cfg: { merchantChatId: env.TELEGRAM_CHAT_ID, dashboardUrl: env.DASHBOARD_URL, explorerTx: (h) => txUrl(TESTNET, h) },
    read: {
      merchant: env.MERCHANT_ADDRESS,
      metrics: () => teller.metrics,
      recentJobs: () => [...teller.jobs.values()],
      deal: (id) => read.deal(id),
      merchantDeals: async () => (await read.recentDeals(100)).filter((d) => d.merchant === env.MERCHANT_ADDRESS),
      reputation: () => read.reputation(env.MERCHANT_ADDRESS),
    },
  });
}

createServer((req, res) => {
  if (req.url === "/healthz") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, teller: chain.tellerAddress, merchant: env.MERCHANT_ADDRESS, metrics: teller.metrics }));
  } else {
    res.writeHead(404).end();
  }
}).listen(env.PORT, () => log("teller up", { teller: chain.tellerAddress, inbox: env.INBOX_DIR, port: env.PORT }));
