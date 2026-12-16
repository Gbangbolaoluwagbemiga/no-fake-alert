import { serve } from "@hono/node-server";
import { initHasher } from "@nofakealert/prover";
import { TESTNET } from "@nofakealert/sdk";
import { buildApp } from "./app";
import { startDesk } from "./desk";
import { loadEnv } from "./env";
import { stellarOps } from "./stellar";
import { openStore } from "./store";
import { createRelayer, relayerKeypair } from "./relayer";

const env = loadEnv();
const log = (msg: string, data: Record<string, unknown> = {}) => console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...data }));

await initHasher();
const store = await openStore(env.DATABASE_URL);
const ops = stellarOps(TESTNET);
const desk = await startDesk(env, TESTNET, ops, log);
const relayerKp = relayerKeypair(env.DEMO_MERCHANT_SECRET);
await ops.ensureFunded(relayerKp.publicKey()).catch((e) => log("relayer funding failed", { error: String(e) }));
const relayer = createRelayer(TESTNET, relayerKp, log);
log("relayer ready", { address: relayer.address });
const app = buildApp({
  relayer,
  net: TESTNET,
  desk,
  store,
  ops,
  corsOrigins: env.CORS_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean),
  faucetUsdc: env.FAUCET_USDC,
});

serve({ fetch: app.fetch, port: env.PORT, hostname: "0.0.0.0" }, (i) => log("api up", { port: i.port, postgres: !!env.DATABASE_URL }));
