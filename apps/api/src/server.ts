import { serve } from "@hono/node-server";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import { initHasher } from "@nofakealert/prover";
import { TESTNET, clients, getDeal, reader } from "@nofakealert/sdk";
import { buildApp } from "./app";
import { startDesk } from "./desk";
import { startFund } from "./fund";
import { startSellDesk } from "./sell";
import { startRate } from "./rate";
import { pushService, vapidFrom } from "./push";
import { kycService } from "./kyc";
import { diditClient } from "./didit";
import { loadEnv } from "./env";
import { stellarOps } from "./stellar";
import { openStore } from "./store";
import { keepActive } from "./keep-active";
import { createRelayer } from "./relayer";
import { unpaidDealLimit } from "./unpaid-deals";
import { startIndexer } from "./indexer";
import { platformService } from "./platforms";
import { startDemoPlatforms } from "./demo-platforms";
import { startTelegram } from "./telegram-bot";
import { cloudTeller } from "./cloud-teller";
import { testbankAccounts } from "./testbank-accounts";
import { errMsg } from "./err";

const env = loadEnv();
const log = (msg: string, data: Record<string, unknown> = {}) => console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...data }));

await initHasher();
const store = await openStore(env.DATABASE_URL, TESTNET.contracts.escrow);
const ops = stellarOps(TESTNET);
const didit = env.DIDIT_API_KEY && env.DIDIT_WORKFLOW_ID && env.DIDIT_WEBHOOK_SECRET
  ? diditClient({ apiKey: env.DIDIT_API_KEY, workflowId: env.DIDIT_WORKFLOW_ID, webhookSecret: env.DIDIT_WEBHOOK_SECRET, ...(env.DIDIT_CALLBACK_URL ? { callbackUrl: env.DIDIT_CALLBACK_URL } : {}) })
  : undefined;
const kyc = kycService(store, env.KYC_PROVIDER ?? (didit ? "didit" : "mock"), didit);
log("kyc", { mock: kyc.offers.mock, didit: kyc.offers.didit });
const desk = await startDesk(env, TESTNET, ops, log, kyc);
const sell = await startSellDesk(env, TESTNET, ops, log, desk.keypair, kyc);
const deskEscrow = clients(TESTNET, { publicKey: desk.keypair.publicKey(), ...basicNodeSigner(desk.keypair, TESTNET.networkPassphrase) }).escrow;
const openAds = keepActive({
  adIds: () => [desk.state.adId, desk.state.eurcAdId, sell.state.adId],
  isActive: async (id) => (await reader(TESTNET).ad(id)).active,
  activate: (id) => ops.submit(desk.keypair.publicKey(), () => deskEscrow.set_ad_active({ ad_id: id, active: true })),
  log,
});
setInterval(() => void openAds.check(), 30_000).unref();
// On shutdown, pause the desk's ads first: a listed ad with no Teller behind it would take
// buyers' deals that nothing auto-releases. Bounded so a slow RPC can't block the exit.
let stopping = false;
for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.on(sig, () => {
    if (stopping) return;
    stopping = true;
    log("shutting down", { signal: sig });
    void Promise.race([openAds.stop().then(() => Promise.allSettled([desk.pause(), sell.pause()])), new Promise((r) => setTimeout(r, 20_000))])
      .catch((e) => log("pause on shutdown failed", { error: errMsg(e) }))
      .finally(() => process.exit(0));
  });
}

const fund = await startFund(env, TESTNET, ops, log);
const unpaidDeals = unpaidDealLimit({
  openedBy: async (payer) => (await store.events({ contract: "escrow", topic: "deal_opened", payer, limit: 50 })).map((e) => ({ dealId: e.dealId!, at: Date.parse(e.at) })),
  deal: async (id) => { const d = await getDeal(BigInt(id), TESTNET); return { state: Number(d.state), payer: d.payer }; },
});
const relayer = createRelayer(TESTNET, env.DEMO_MERCHANT_SECRET, log, 4, unpaidDeals);
for (const a of relayer.addresses) await ops.ensureFunded(a).catch((e) => log("relayer funding failed", { error: errMsg(e) }));
log("relayer ready", { channels: relayer.addresses });
const push = pushService(store, vapidFrom(env.DEMO_MERCHANT_SECRET));
const allowLocal = env.WEBHOOK_ALLOW_LOCAL === "1";
const platforms = platformService({ net: TESTNET, store, log, allowLocal });
const publicUrl = env.PUBLIC_URL ?? (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : allowLocal ? `http://127.0.0.1:${env.PORT}` : undefined);
// One TestBank ledger for every page that pays (its per-account queue must be shared).
const tb = testbankAccounts(store);
const cloud = env.CLOUD_TELLER_URL && env.CLOUD_TELLER_TOKEN && env.CLOUD_DESK_AD_ID !== undefined
  ? cloudTeller({ url: env.CLOUD_TELLER_URL, token: env.CLOUD_TELLER_TOKEN, adId: env.CLOUD_DESK_AD_ID })
  : undefined;
const demoPlatforms = await startDemoPlatforms({ env, net: TESTNET, ops, log, desk, platforms, tb, ...(cloud ? { cloud } : {}), ...(publicUrl ? { publicUrl } : {}) })
  .catch((e) => { log("demo platforms failed to start", { error: errMsg(e) }); return undefined; });
// Testnet rent rose in Dec 2026 (one order or deal costs hundreds of testnet XLM), so every
// account the API pays from is kept topped up from friendbot (stellar.ts topUp). Testnet only.
const payers = () => [
  desk.keypair.publicKey(), desk.tellerAddress, desk.arbiter.publicKey(),
  fund.info().sponsor, fund.info().school.address,
  ...relayer.addresses,
  ...(demoPlatforms ? Object.values(demoPlatforms.keys).map((k) => k.publicKey()) : []),
];
const topUpAll = async () => {
  for (const a of payers()) {
    const topped = await ops.topUp(a).catch((e) => { log("top-up failed", { account: a, error: errMsg(e) }); return false; });
    if (topped) log("topped up from friendbot", { account: a });
  }
};
void topUpAll();
setInterval(() => void topUpAll(), 5 * 60_000).unref();

const telegram = env.TELEGRAM_BOT_TOKEN ? startTelegram({ token: env.TELEGRAM_BOT_TOKEN, net: TESTNET, store, webUrl: env.WEB_URL, log }) : undefined;
const indexer = startIndexer(TESTNET, store, log, 6_000, (events) => Promise.allSettled([push.notify(events), platforms.pump(), ...(telegram ? [telegram.service.notify(events)] : [])]), platforms.queue);
platforms.start();
const app = buildApp({
  indexer: indexer.state,
  relayer,
  platforms,
  ...(demoPlatforms ? { demoPlatforms } : {}),
  net: TESTNET,
  ...(telegram ? { telegram } : {}),
  desk,
  sell,
  rate: startRate(log),
  push,
  fund,
  kyc,
  ...(env.DIDIT_WEBHOOK_SECRET ? { diditWebhookSecret: env.DIDIT_WEBHOOK_SECRET } : {}),
  store,
  ops,
  corsOrigins: env.CORS_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean),
  faucetUsdc: env.FAUCET_USDC,
  tb,
  ...(cloud ? { cloud } : {}),
});

serve({ fetch: app.fetch, port: env.PORT, hostname: "0.0.0.0" }, (i) => log("api up", { port: i.port, postgres: !!env.DATABASE_URL }));
