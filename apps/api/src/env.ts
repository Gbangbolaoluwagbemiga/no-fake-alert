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
  /** KYC for the stolen-account name match: "mock" (MOCK, test only; the demo) or "didit" (real; adapter not built). */
  KYC_PROVIDER: z.enum(["mock", "didit"]).default("mock"),
  /** This API's public base URL, for the demo platforms' webhooks. On Railway it defaults to the service domain. */
  PUBLIC_URL: z.string().url().optional(),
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
  const r = Env.safeParse(src);
  if (!r.success) {
    for (const i of r.error.issues) console.error(`config: ${i.path.join(".")}: ${i.message}`);
    process.exit(1);
  }
  return r.data;
}
