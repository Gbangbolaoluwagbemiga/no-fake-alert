import { serve } from "@hono/node-server";
import { initHasher } from "@nofakealert/prover";
import { TESTNET } from "@nofakealert/sdk";
import { buildApp } from "./app";
import { startDesk } from "./desk";
import { loadEnv } from "./env";
import { stellarOps } from "./stellar";
import { openStore } from "./store";
import { createRelayer } from "./relayer";
import { startIndexer } from "./indexer";

const env = loadEnv();
const log = (msg: string, data: Record<string, unknown> = {}) => console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...data }));

await initHasher();
const store = await openStore(env.DATABASE_URL);
const ops = stellarOps(TESTNET);
const desk = await startDesk(env, TESTNET, ops, log);
const relayer = createRelayer(TESTNET, env.DEMO_MERCHANT_SECRET, log);
for (const a of relayer.addresses) await ops.ensureFunded(a).catch((e) => log("relayer funding failed", { error: String(e) }));
log("relayer ready", { channels: relayer.addresses });
const indexer = startIndexer(TESTNET, store, log);
const app = buildApp({
  indexer: indexer.state,
  relayer,
  net: TESTNET,
  desk,
  store,
  ops,
  corsOrigins: env.CORS_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean),
  faucetUsdc: env.FAUCET_USDC,
});

serve({ fetch: app.fetch, port: env.PORT, hostname: "0.0.0.0" }, (i) => log("api up", { port: i.port, postgres: !!env.DATABASE_URL }));
