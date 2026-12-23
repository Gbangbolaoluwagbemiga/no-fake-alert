import { readFileSync } from "node:fs";
import type { Keypair } from "@stellar/stellar-sdk";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import type { CompiledCircuit, InputMap } from "@noir-lang/noir_js";
import { TESTBANK_DEBIT } from "@nofakealert/bank-templates";
import { buildAlertInputs, commitments, modulusFromKey } from "@nofakealert/prover";
import { clients, reader, type AdView, type DealView, type NfaNetwork } from "@nofakealert/sdk";
import { nativeProver, sentHash } from "@nofakealert/teller";
import { loadOrCreateKey, signCreditAlert, signDebitAlert } from "@nofakealert/testbank";
import { DESK, hex32, salt, type Log } from "./desk";
import type { AppEnv } from "./env";
import type { Kyc } from "./kyc";
import { UNIT, type StellarOps } from "./stellar";
import { errMsg } from "./err";

/**
 * The other direction: the demo desk buys USDC. A user locks USDC in a sell deal and names
 * their own TestBank account as the naira recipient (stored on the deal, T34). The desk
 * then pays naira, which here means TestBank emails:
 *   - the desk a debit alert ("sent ₦X to ****L4"), which the desk proves and submits with
 *     claim_paid, starting the Classic-mode default timer (T14, T31);
 *   - the user a credit alert, which the user can check (and even prove) before releasing.
 * The desk can never take the USDC early: release_manual needs the user's own auth, and
 * finalize_default only pays after the Classic window passes with no flag from the user.
 */
export const SELL = {
  rateKobo: 158_000n, // ₦1,580 per USDC: the desk buys a little below its sell rate
  minAmount: 1n * UNIT,
  maxAmount: 50n * UNIT,
  payerLast4: String(DESK.last4),
  pollMs: 15_000,
};

/** The demo TestBank inbox a sell-side user receives naira alerts at. Deterministic, so the web app can compute the same address. */
export const userInbox = (address: string) => `${address.slice(0, 12).toLowerCase()}@user.testbank.nfa`;

/** Pay a deal once; a failed payment is retried at most 3 times, a minute apart. Never pays twice: a paid job is final. */
export const shouldPay = (j: SellJob | undefined, now: number) => !j || (j.outcome === "failed" && j.attempts < 3 && now - (j.steps.at(-1)?.at ?? 0) > 60_000);

export interface SellStep { at: number; text: string; tx?: string }
export interface SellJob { dealId: string; steps: SellStep[]; outcome: "running" | "paid" | "failed" | "finalized"; attempts: number; creditEml?: string; sessionId?: string; error?: string }

export async function startSellDesk(env: AppEnv, net: NfaNetwork, ops: StellarOps, log: Log, merchant: Keypair, kyc?: Kyc) {
  const read = reader(net);
  const { escrow } = clients(net, { publicKey: merchant.publicKey(), ...basicNodeSigner(merchant, net.networkPassphrase) });
  const circuit = JSON.parse(readFileSync(env.DEBIT_CIRCUIT_PATH, "utf8")) as CompiledCircuit;
  const bankKey = loadOrCreateKey();
  const modulus = modulusFromKey(readFileSync(env.BANK_KEY_PEM, "utf8"));
  const prover = nativeProver(env.BB_PATH, log);
  const toSalt = salt(env.DEMO_MERCHANT_SECRET, "nfa-desk-to-salt");
  const nameSalt = salt(env.DEMO_MERCHANT_SECRET, "nfa-desk-name-salt");
  const state = { adId: null as number | null, ready: false, error: null as string | null };
  const jobs = new Map<string, SellJob>();
  const busy = new Set<string>();

  async function findAd(): Promise<AdView | null> {
    const ads = await read.ads();
    return ads.reverse().find((a) => a.merchant === merchant.publicKey() && a.side === 1) ?? null;
  }

  async function bootstrap() {
    let ad = await findAd();
    if (!ad) {
      const sent = await ops.submit(merchant.publicKey(), () => escrow.create_ad({
        merchant: merchant.publicKey(),
        side: 1,
        asset: net.contracts.usdc,
        rate_kobo: SELL.rateKobo,
        min_amount: SELL.minAmount,
        max_amount: SELL.maxAmount,
        // Unused for sell deals (the taker's own account is the recipient), but required by create_ad.
        recipient: {
          bank_id: "TESTBANK",
          email_hash: hex32(commitments.toAddress(DESK.alertAddress, toSalt)),
          last4: DESK.last4,
          name_hash: hex32(commitments.name(DESK.name, nameSalt)),
        },
        teller_signer: undefined,
      }));
      log("desk sell ad created", { tx: sentHash(sent) });
      ad = await findAd();
      if (!ad) throw new Error("sell ad not found after create_ad");
    }
    if (!ad.active) {
      await ops.submit(merchant.publicKey(), () => escrow.set_ad_active({ ad_id: ad.id, active: true }));
    }
    state.adId = ad.id;
    state.ready = true;
    state.error = null;
  }

  const step = (j: SellJob, text: string, tx?: string) => { j.steps.push({ at: Date.now(), text, ...(tx ? { tx } : {}) }); };

  /** Pays one sell deal: TestBank transfer, then a debit proof on-chain. */
  async function pay(deal: DealView) {
    const id = deal.id.toString();
    const job: SellJob = jobs.get(id) ?? { dealId: id, steps: [], outcome: "running", attempts: 0 };
    jobs.set(id, job);
    job.attempts += 1;
    job.outcome = "running";
    try {
      const reference = Buffer.from(deal.reference).subarray(1, 11).toString("ascii");
      const recipientLast4 = String(deal.recipient.last4).padStart(4, "0");
      const verified = await kyc?.get(deal.locker).catch(() => null);
      const recipientName = verified?.name ?? "TESTBANK CUSTOMER";
      const date = new Date(Math.max(Date.now(), (Number(deal.created_at) + 1) * 1000));
      step(job, `Desk sent ₦${(Number(deal.naira_kobo) / 100).toLocaleString("en-NG", { minimumFractionDigits: 2 })} to ****${recipientLast4} at TestBank`);
      job.creditEml = signCreditAlert({ to: userInbox(deal.locker), amountKobo: deal.naira_kobo, last4: recipientLast4, senderName: DESK.name, narration: reference, date }, bankKey);
      const { eml: debitEml, sessionId } = signDebitAlert({ to: DESK.alertAddress, amountKobo: deal.naira_kobo, last4: SELL.payerLast4, recipientLast4, recipientName, narration: reference, date }, bankKey);
      job.sessionId = sessionId;
      step(job, "TestBank emailed the desk a DKIM-signed debit alert");
      const { inputs } = buildAlertInputs(debitEml, TESTBANK_DEBIT, modulus, { to: 1n, name: 0n });
      const t0 = Date.now();
      const r = await prover.prove(circuit, inputs as unknown as InputMap);
      step(job, `Desk proved its debit alert in ${((Date.now() - t0) / 1000).toFixed(1)}s (the email stays on the desk)`);
      const public_inputs: Buffer[] = [];
      for (let i = 0; i < r.publicInputs.length; i += 32) public_inputs.push(Buffer.from(r.publicInputs.subarray(i, i + 32)));
      const sent = await ops.submit(merchant.publicKey(), () => escrow.claim_paid({ deal_id: deal.id, circuit_id: net.circuits.testbankDebit, proof: Buffer.from(r.proof), public_inputs }));
      step(job, "nfa_escrow verified the debit proof: deal is now PaidClaimed", sentHash(sent));
      job.outcome = "paid";
      log("desk paid a sell deal", { deal: id, tx: sentHash(sent) });
    } catch (e) {
      job.outcome = "failed";
      job.error = String((e as Error).message ?? e).slice(0, 300);
      step(job, `Payment failed: ${job.error}`);
      log("desk sell payment failed", { deal: id, error: job.error });
    }
  }

  /** Matches the locker's bond on a disputed sell deal, so the desk isn't lost by default (T17). */
  async function matchBond(deal: DealView) {
    const sent = await ops.submit(merchant.publicKey(), () => escrow.match_bond({ deal_id: deal.id }));
    log("desk matched the bond on a disputed sell deal", { deal: deal.id.toString(), tx: sentHash(sent) });
    const j = jobs.get(deal.id.toString());
    if (j) step(j, "The user flagged 'not received'; the desk matched the bond and the arbiter will rule", sentHash(sent));
  }

  /** After the Classic window passes with no flag, anyone may finalize; the desk does it for itself. */
  async function finalize(deal: DealView) {
    const sent = await ops.submit(merchant.publicKey(), () => escrow.finalize_default({ deal_id: deal.id }));
    log("desk finalized a sell deal by default", { deal: deal.id.toString(), tx: sentHash(sent) });
    const j = jobs.get(deal.id.toString());
    if (j) { step(j, "No flag within the window: USDC released to the desk by default", sentHash(sent)); j.outcome = "finalized"; }
  }

  async function tick() {
    if (!state.ready) return;
    const mine = (await read.recentDeals(60)).filter((d) => d.merchant === merchant.publicKey() && d.side === 1);
    for (const d of mine) {
      const id = d.id.toString();
      if (busy.has(id)) continue;
      busy.add(id);
      try {
        if (d.state === 0 && BigInt(Math.floor(Date.now() / 1000)) < d.pay_by && shouldPay(jobs.get(id), Date.now())) await pay(d);
        else if (d.state === 2 && d.payer_bond_required && d.payer_bond === 0n) await matchBond(d);
        else if (d.state === 1 && (await read.canFinalizeDefault(d.id))) await finalize(d);
      } catch (e) {
        log("sell upkeep failed", { deal: id, error: errMsg(e) });
      } finally {
        busy.delete(id);
      }
    }
  }

  const boot = async () => {
    try { await bootstrap(); log("sell desk ready", { ad: state.adId }); }
    catch (e) { state.error = (e as Error).message.slice(0, 300); log("sell desk bootstrap failed; retrying in 60s", { error: state.error }); setTimeout(boot, 60_000); }
  };
  await boot();
  const timer = setInterval(() => { tick().catch((e) => log("sell tick failed", { error: errMsg(e) })); }, SELL.pollMs);
  timer.unref();

  async function pause() {
    const adId = state.adId;
    if (adId === null) return;
    await ops.submit(merchant.publicKey(), () => escrow.set_ad_active({ ad_id: adId, active: false }));
    log("desk sell ad paused for shutdown", { ad: state.adId });
  }

  return {
    state,
    pause,
    /** Pays now instead of waiting for the next poll (called right after a user opens a deal). */
    nudge: () => tick(),
    /** Progress for a deal. The credit alert is TestBank demo mail for the user's demo inbox (public test key, D-006). */
    job: (dealId: string) => jobs.get(dealId) ?? null,
  };
}

export type SellDesk = Awaited<ReturnType<typeof startSellDesk>>;
