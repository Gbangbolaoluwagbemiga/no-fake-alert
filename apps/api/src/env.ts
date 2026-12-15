import { join, resolve } from "node:path";
import { z } from "zod";

const root = resolve(import.meta.dirname, "../../..");
const secret = (name: string) => z.string().regex(/^S[A-Z2-7]{55}$/, `${name} must be a Stellar secret key`);

const Env = z.object({
  PORT: z.coerce.number().default(8787),
  /** Comma-separated origins allowed to call the API from a browser. */
  CORS_ORIGINS: z.string().default("http://localhost:3000"),
  /** Demo desk merchant: creates the TestBank ad, tops up liquidity, pays the faucet. Testnet only. */
  DEMO_MERCHANT_SECRET: secret("DEMO_MERCHANT_SECRET"),
  /** The desk's scoped Teller key: heartbeat and flag only. */
  TELLER_SECRET: secret("TELLER_SECRET"),
  DATABASE_URL: z.string().optional(),
  CIRCUIT_PATH: z.string().default(join(root, "circuits/target/testbank_credit.json")),
  BANK_KEY_PEM: z.string().default(join(root, "fixtures/testbank/keys/nfa2026.public.pem")),
  BB_PATH: z.string().optional(),
  HEARTBEAT_SECS: z.coerce.number().default(600),
  FAUCET_USDC: z.coerce.number().default(25),
});

export type AppEnv = z.infer<typeof Env>;

/** Validates env at startup and exits with field names (never values) on error. */
export function loadEnv(src: NodeJS.ProcessEnv = process.env): AppEnv {
  const r = Env.safeParse(src);
  if (!r.success) {
    for (const i of r.error.issues) console.error(`config: ${i.path.join(".")}: ${i.message}`);
    process.exit(1);
  }
  return r.data;
}
