import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import type { CompiledCircuit } from "@noir-lang/noir_js";
import { TESTBANK_CREDIT } from "@nofakealert/bank-templates";
import { commitments } from "@nofakealert/prover";
import { clients, reader, type AdView, type NfaNetwork } from "@nofakealert/sdk";
import { Teller, nativeProver, rpcChain, sentHash, watchInbox } from "@nofakealert/teller";
import type { AppEnv } from "./env";
import type { Kyc } from "./kyc";
import { UNIT, type StellarOps } from "./stellar";

/**
 * The hosted demo desk: a TestBank merchant whose Teller runs on this server, so anyone
 * can try the whole flow from a browser. A real merchant runs Teller on their own machine
 * with only the scoped teller key; here both demo keys live in the server's env because
 * the desk is a testnet demo of a fictional bank account. Documented in the README.
 */
export const DESK = {
  name: "NFA DEMO DESK",
  alertAddress: "desk@merchant.testbank.nfa",
  bank: "TestBank",
  accountNumber: "0012343456",
  last4: 3456,
  rateKobo: 160_000n, // ₦1,600 per USDC
  minAmount: 1n * UNIT,
  maxAmount: 100n * UNIT,
  targetLiquidity: 250n * UNIT,
  lowLiquidity: 80n * UNIT,
  bondReserve: 20n * UNIT,
};

/** Salts derived from the merchant key: stable across restarts, never stored or logged. */
export function salt(secret: string, label: string) {
  return BigInt("0x" + createHmac("sha256", secret).update(label).digest("hex").slice(0, 32));
}

export const hex32 = (v: bigint) => Buffer.from(v.toString(16).padStart(64, "0"), "hex");

export type Log = (msg: string, data?: Record<string, unknown>) => void;

export async function startDesk(env: AppEnv, net: NfaNetwork, ops: StellarOps, log: Log, kyc?: Kyc) {
  const merchant = Keypair.fromSecret(env.DEMO_MERCHANT_SECRET);
  const tellerKp = Keypair.fromSecret(env.TELLER_SECRET);
  const toSalt = salt(env.DEMO_MERCHANT_SECRET, "nfa-desk-to-salt");
  const nameSalt = salt(env.DEMO_MERCHANT_SECRET, "nfa-desk-name-salt");
  const read = reader(net);
  const { escrow } = clients(net, { publicKey: merchant.publicKey(), ...basicNodeSigner(merchant, net.networkPassphrase) });

  const state = { adId: null as number | null, ready: false, error: null as string | null };
  // Hosted demo arbiter (testnet): registered in nfa_arbitration by the admin; rules desk disputes from the arbiter console.
  const arbiter = Keypair.fromRawEd25519Seed(createHmac("sha256", env.DEMO_MERCHANT_SECRET).update("nfa-arbiter").digest());

  const teller = new Teller(
    {
      template: TESTBANK_CREDIT,
      circuitId: net.circuits.testbankCredit,
      circuit: JSON.parse(readFileSync(env.CIRCUIT_PATH, "utf8")) as CompiledCircuit,
      bankPublicKeyPem: readFileSync(env.BANK_KEY_PEM, "utf8"),
      alertAddress: DESK.alertAddress,
      salts: { to: toSalt, name: nameSalt },
      ...(kyc ? { verifiedName: async (payer: string) => { const r = await kyc.get(payer); return r ? { name: r.name, provider: r.provider } : null; } } : {}),
    },
    rpcChain(net, merchant.publicKey(), env.TELLER_SECRET),
    nativeProver(env.BB_PATH, log),
    log,
  );

  async function findAd(): Promise<AdView | null> {
    const ads = await read.ads();
    // Active or paused: a desk that was stopped (and paused its ad) picks the same ad up again.
    return ads.reverse().find((a) => a.merchant === merchant.publicKey() && a.teller_signer === tellerKp.publicKey()) ?? null;
  }

  /** Keeps enough USDC in the merchant wallet, buying it on the testnet DEX when low. */
  async function ensureUsdc(min: bigint) {
    await ops.ensureUsdcTrustline(merchant);
    let bal = await ops.usdcBalance(merchant.publicKey());
    if (bal >= min) return bal;
    const xlm = await ops.xlmBalance(merchant.publicKey());
    const spend = Math.min(2_000, Math.floor(xlm - 50));
    if (spend > 10) {
      await ops.buyUsdc(merchant, spend, 1);
      bal = await ops.usdcBalance(merchant.publicKey());
      log("desk bought testnet USDC on the DEX", { usdc: Number(bal) / 1e7 });
    }
    return bal;
  }

  async function bootstrap() {
    await ops.ensureFunded(merchant.publicKey());
    await ops.ensureFunded(tellerKp.publicKey());
    await ops.ensureFunded(arbiter.publicKey());
    // The arbiter's fee is paid in USDC; a G-address can't receive it without a trustline.
    await ops.ensureUsdcTrustline(arbiter);
    await ensureUsdc(DESK.targetLiquidity + DESK.bondReserve);
    let ad = await findAd();
    if (!ad) {
      const tx = await escrow.create_ad({
        merchant: merchant.publicKey(),
        side: 0,
        asset: net.contracts.usdc,
        rate_kobo: DESK.rateKobo,
        min_amount: DESK.minAmount,
        max_amount: DESK.maxAmount,
        recipient: {
          bank_id: "TESTBANK",
          email_hash: hex32(commitments.toAddress(DESK.alertAddress, toSalt)),
          last4: DESK.last4,
          name_hash: hex32(commitments.name(DESK.name, nameSalt)),
        },
        teller_signer: tellerKp.publicKey(),
      });
      const sent = await ops.serial(merchant.publicKey(), () => tx.signAndSend());
      log("desk ad created", { tx: sentHash(sent) });
      ad = await findAd();
      if (!ad) throw new Error("ad not found after create_ad");
      const reserve = await escrow.deposit_bond_reserve({ ad_id: ad.id, amount: DESK.bondReserve });
      await ops.serial(merchant.publicKey(), () => reserve.signAndSend());
    }
    state.adId = ad.id;
    if (!ad.active) {
      const on = await escrow.set_ad_active({ ad_id: ad.id, active: true });
      await ops.serial(merchant.publicKey(), () => on.signAndSend());
      log("desk ad reactivated", { ad: ad.id });
    }
    await topUp();
    state.ready = true;
    state.error = null;
  }

  async function topUp() {
    if (state.adId === null) return;
    const ad = await read.ad(state.adId);
    if (ad.liquidity >= DESK.lowLiquidity) return;
    const want = DESK.targetLiquidity - ad.liquidity;
    const bal = await ensureUsdc(want);
    const amount = bal < want ? bal : want;
    if (amount <= 0n) return;
    const dep = await escrow.deposit_liquidity({ ad_id: state.adId, amount });
    const sent = await ops.serial(merchant.publicKey(), () => dep.signAndSend());
    log("desk liquidity topped up", { usdc: Number(amount) / 1e7, tx: sentHash(sent) });
  }

  /** Refunds the desk's expired, unpaid deals back to its ad (refund_expired is callable by anyone). */
  async function refundExpired() {
    const now = BigInt(Math.floor(Date.now() / 1000));
    for (const d of await read.recentDeals(60)) {
      if (d.merchant !== merchant.publicKey() || d.state !== 0 || d.pay_by > now) continue;
      try {
        const rf = await escrow.refund_expired({ deal_id: d.id });
        const sent = await ops.serial(merchant.publicKey(), () => rf.signAndSend());
        log("desk refunded an expired deal", { deal: d.id.toString(), tx: sentHash(sent) });
      } catch (e) {
        log("refund_expired failed", { deal: d.id.toString(), error: String(e).slice(0, 200) });
      }
    }
  }

  const boot = async () => {
    try { await bootstrap(); log("desk ready", { ad: state.adId, merchant: merchant.publicKey(), teller: tellerKp.publicKey() }); }
    catch (e) { state.error = (e as Error).message.slice(0, 300); log("desk bootstrap failed; retrying in 60s", { error: state.error }); setTimeout(boot, 60_000); }
  };
  await boot();
  teller.startHeartbeat(() => (state.adId === null ? [] : [state.adId]), env.HEARTBEAT_SECS);
  if (env.INBOX_DIR) {
    watchInbox(env.INBOX_DIR, (eml, file) => log("inbox alert", { file, job: teller.submit(eml) }));
    log("desk watching inbox", { dir: env.INBOX_DIR });
  }
  let autoFlagAfter = { v: 180, at: 0 };
  teller.startAutoFlag(
    async () => (await read.recentDeals(60))
      .filter((d) => d.merchant === merchant.publicKey() && d.state === 1)
      .map((d) => ({ id: d.id, paidClaimedAt: d.paid_claimed_at })),
    async () => {
      if (Date.now() - autoFlagAfter.at > 5 * 60_000) autoFlagAfter = { v: Number((await escrow.config()).result.unwrap().auto_flag_after), at: Date.now() };
      return autoFlagAfter.v;
    },
  );
  setInterval(() => {
    refundExpired().then(topUp).catch((e) => log("desk upkeep failed", { error: String(e).slice(0, 200) }));
  }, 5 * 60_000);

  /**
   * Pauses the desk's ad so no one can open a deal that no Teller is watching. Called on
   * shutdown; the next start reactivates the same ad.
   */
  async function pause() {
    if (state.adId === null) return;
    const off = await escrow.set_ad_active({ ad_id: state.adId, active: false });
    const sent = await ops.serial(merchant.publicKey(), () => off.signAndSend());
    log("desk ad paused for shutdown", { ad: state.adId, tx: sentHash(sent) });
  }

  return {
    pause,
    teller,
    state,
    merchant: merchant.publicKey(),
    tellerAddress: tellerKp.publicKey(),
    keypair: merchant,
    arbiter,
    topUp,
  };
}

export type Desk = Awaited<ReturnType<typeof startDesk>>;
