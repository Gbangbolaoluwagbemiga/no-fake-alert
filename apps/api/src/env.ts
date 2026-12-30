import { join, resolve } from "node:path";
import { z } from "zod";
import { localDeskKeys } from "./local-keys";

const root = resolve(import.meta.dirname, "../../..");
const secret = (name: string) => z.string().regex(/^S[A-Z2-7]{55}$/, `${name} must be a Stellar secret key`);

const Env = z.object({
  PORT: z.coerce.number().default(8787),
  /** Comma-separated origins allowed to call the API from a browser. */
  CORS_ORIGINS: z.string().default("http://localhost:3000"),
  /**
   * Demo desk merchant: creates the TestBank ad, tops up liquidity, pays the faucet. Testnet only.
   * Leave both secrets unset for a local run: LOCAL_KEYS_FILE then holds generated testnet keys.
   */
  DEMO_MERCHANT_SECRET: secret("DEMO_MERCHANT_SECRET"),
  /** The desk's scoped Teller key: heartbeat and flag only. */
  TELLER_SECRET: secret("TELLER_SECRET"),
  DATABASE_URL: z.string().optional(),
  CIRCUIT_PATH: z.string().default(join(root, "circuits/target/testbank_credit.json")),
  DEBIT_CIRCUIT_PATH: z.string().default(join(root, "circuits/target/testbank_debit.json")),
  BANK_KEY_PEM: z.string().default(join(root, "fixtures/testbank/keys/nfa2026.public.pem")),
  BB_PATH: z.string().optional(),
  HEARTBEAT_SECS: z.coerce.number().default(600),
  FAUCET_USDC: z.coerce.number().default(25),
  /** Optional watched folder: `testbank credit --deal N --out <dir>` drops alerts here for the desk's Teller. */
  INBOX_DIR: z.string().optional(),
  /**
   * KYC for the stolen-account name match: "didit" (ID document + liveness) or "mock" (MOCK, test
   * only: a typed name). Unset, a server with the three DIDIT_* values uses Didit alone, and one
   * without them falls back to the mock, so a local run works with no keys.
   */
  KYC_PROVIDER: z.enum(["mock", "didit"]).optional(),
  DIDIT_API_KEY: z.string().min(16).optional(),
  DIDIT_WORKFLOW_ID: z.string().uuid().optional(),
  DIDIT_WEBHOOK_SECRET: z.string().min(16).optional(),
  /** Where Didit sends the person after verifying: the web app's /kyc/done page. */
  DIDIT_CALLBACK_URL: z.string().url().optional(),
  /** This API's public base URL, for the demo platforms' webhooks. On Railway it defaults to the service domain. */
  PUBLIC_URL: z.string().url().optional(),
  /** The shared Telegram bot (telegram.ts). Unset: no bot, /telegram answers 503. */
  TELEGRAM_BOT_TOKEN: z.string().regex(/^\d+:[A-Za-z0-9_-]{30,}$/, "TELEGRAM_BOT_TOKEN must be a BotFather token").optional(),
  WEB_URL: z.string().url().default("https://no-fake-alert.vercel.app"),
  /** The cloud desk (cloud-teller.ts): its Teller's URL, inbox token and ad. All three or none. */
  CLOUD_TELLER_URL: z.string().url().optional(),
  CLOUD_TELLER_TOKEN: z.string().min(24).optional(),
  CLOUD_DESK_AD_ID: z.coerce.number().int().nonnegative().optional(),
  /**
   * "1" lets webhooks use http and private addresses: only for a local run (docker compose).
   * Never on a public server, where it would let anyone make this server call its own network.
   */
  WEBHOOK_ALLOW_LOCAL: z.enum(["0", "1"]).default("0"),
});

const LOCAL_KEYS_FILE = join(root, ".local/desk-keys.json");

export type AppEnv = z.infer<typeof Env>;

/** Validates env at startup and exits with field names (never values) on error. */
export function loadEnv(src: NodeJS.ProcessEnv = process.env): AppEnv {
  if (!src.DEMO_MERCHANT_SECRET && !src.TELLER_SECRET) {
    const file = src.LOCAL_KEYS_FILE ?? LOCAL_KEYS_FILE;
    const { keys, created } = localDeskKeys(file);
    console.log(JSON.stringify({ msg: created ? "generated local testnet desk keys" : "using local testnet desk keys", file }));
    src = { ...src, ...keys };
  }
  const r = Env.superRefine((e, ctx) => {
    const set = [e.DIDIT_API_KEY, e.DIDIT_WORKFLOW_ID, e.DIDIT_WEBHOOK_SECRET].filter(Boolean).length;
    if (set !== 0 && set !== 3) ctx.addIssue({ code: "custom", path: ["DIDIT_API_KEY"], message: "set all three of DIDIT_API_KEY, DIDIT_WORKFLOW_ID and DIDIT_WEBHOOK_SECRET, or none" });
    if (e.KYC_PROVIDER === "didit" && set !== 3) ctx.addIssue({ code: "custom", path: ["KYC_PROVIDER"], message: "KYC_PROVIDER=didit needs the DIDIT_* settings" });
  }).safeParse(src);
  if (!r.success) {
    for (const i of r.error.issues) console.error(`config: ${i.path.join(".")}: ${i.message}`);
    process.exit(1);
  }
  return r.data;
}
