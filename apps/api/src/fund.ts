import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import type { CompiledCircuit, InputMap } from "@noir-lang/noir_js";
import { TESTBANK_CREDIT } from "@nofakealert/bank-templates";
import { buildCreditInputs, commitments, modulusFromKey } from "@nofakealert/prover";
import { clients, decodeReference, reader, type CampaignView, type NfaNetwork } from "@nofakealert/sdk";
import { nativeProver, sentHash } from "@nofakealert/teller";
import { loadOrCreateKey, signCreditAlert } from "@nofakealert/testbank";
import { hex32, salt, type Log } from "./desk";
import type { AppEnv } from "./env";
import { errMsg } from "./err";
import { BUDGET, matchOf, refillAmount, usableCampaign } from "./fund-budget";
import { serial } from "./serial";
import type { StellarOps } from "./stellar";

/**
 * Hosted demo of the second app on verify_naira_payment: the Naira Match Fund
 * (contracts/nfa-match-fund). A demo sponsor funds a campaign for a fictional school paid at
 * TestBank; the school's "Teller" here signs nothing but its own settle transactions: it
 * receives the TestBank credit alert for a donation, proves it and calls settle(). The USDC
 * can only go to the school's address, and only if the proof matches the pledge.
 */
export const SCHOOL = {
  name: "IKORODU COMMUNITY SCHOOL",
  title: "Books for Ikorodu Community School (demo)",
  alertAddress: "school@beneficiary.testbank.nfa",
  last4: 7788,
  rateKobo: 160_000n,
  matchBps: 10_000,
  durationSecs: 30 * 24 * 3600,
};

const derived = (secret: string, label: string) => Keypair.fromRawEd25519Seed(createHmac("sha256", secret).update(label).digest());

export async function startFund(env: AppEnv, net: NfaNetwork, ops: StellarOps, log: Log) {
  const sponsor = derived(env.DEMO_MERCHANT_SECRET, "nfa-fund-sponsor");
  const school = derived(env.DEMO_MERCHANT_SECRET, "nfa-fund-school");
  const toSalt = salt(env.DEMO_MERCHANT_SECRET, "nfa-fund-school-to-salt");
  const read = reader(net);
  const asSponsor = clients(net, { publicKey: sponsor.publicKey(), ...basicNodeSigner(sponsor, net.networkPassphrase) }).matchFund;
  const asSchool = clients(net, { publicKey: school.publicKey(), ...basicNodeSigner(school, net.networkPassphrase) }).matchFund;
  const circuit = JSON.parse(readFileSync(env.CIRCUIT_PATH, "utf8")) as CompiledCircuit;
  const bankKey = loadOrCreateKey();
  const modulus = modulusFromKey(readFileSync(env.BANK_KEY_PEM, "utf8"));
  const prover = nativeProver(env.BB_PATH, log);
  const emailHash = hex32(commitments.toAddress(SCHOOL.alertAddress, toSalt));
  const state = { campaignId: null as number | null, ready: false, error: null as string | null };

  async function findCampaign(): Promise<CampaignView | null> {
    const n = await read.campaignCount();
    const now = Math.floor(Date.now() / 1000);
    for (let i = n - 1; i >= 0 && i >= n - 20; i--) {
      const c = await read.campaign(i);
      if (usableCampaign(c, sponsor.publicKey(), now)) return c;
    }
    return null;
  }

  /** Up to `want` USDC from the sponsor's balance, buying more on the testnet DEX if it's short. */
  async function sponsorUsdc(want: bigint) {
    let bal = await ops.usdcBalance(sponsor.publicKey());
    if (bal < want) {
      await ops.buyUsdc(sponsor, 1_500, 1);
      bal = await ops.usdcBalance(sponsor.publicKey());
    }
    return bal < want ? bal : want;
  }

  /** Refills a campaign that is low, or too small for a donation that needs `need` USDC units. */
  const refill = (campaignId: number, need = 0n) => serial("nfa-fund-budget", async () => {
    const want = refillAmount((await read.campaign(campaignId)).budget, need);
    if (want === 0n) return;
    const amount = await sponsorUsdc(want);
    if (amount <= 0n) throw new Error("the demo sponsor has no USDC to add");
    const sent = await ops.submit(sponsor.publicKey(), () => asSponsor.top_up({ campaign_id: campaignId, from: sponsor.publicKey(), amount }));
    log("fund budget topped up", { campaign: campaignId, usdc: Number(amount) / 1e7, tx: sentHash(sent) });
  });

  async function bootstrap() {
    await ops.ensureFunded(sponsor.publicKey());
    await ops.ensureFunded(school.publicKey());
    // A G-address needs a USDC trustline to receive the matched USDC.
    await ops.ensureUsdcTrustline(school);
    await ops.ensureUsdcTrustline(sponsor);
    let c = await findCampaign();
    if (!c) {
      const budget = await sponsorUsdc(BUDGET.target);
      const sent = await ops.submit(sponsor.publicKey(), () => asSponsor.create_campaign({
        sponsor: sponsor.publicKey(),
        beneficiary: school.publicKey(),
        recipient: { bank_id: "TESTBANK", email_hash: emailHash, last4: SCHOOL.last4 },
        asset: net.contracts.usdc,
        title: SCHOOL.title,
        rate_kobo: SCHOOL.rateKobo,
        match_bps: SCHOOL.matchBps,
        budget,
        deadline: BigInt(Math.floor(Date.now() / 1000) + SCHOOL.durationSecs),
      }));
      log("fund campaign created", { tx: sentHash(sent), usdc: Number(budget) / 1e7 });
      c = await findCampaign();
      if (!c) throw new Error("campaign not found after create_campaign");
    }
    state.campaignId = c.id;
    state.ready = true;
    state.error = null;
    await refill(c.id); // last: a failed refill is retried, and the campaign stays usable meanwhile
  }

  const boot = async () => {
    try { await bootstrap(); log("fund ready", { campaign: state.campaignId, school: school.publicKey() }); }
    catch (e) { state.error = (e as Error).message.slice(0, 300); log("fund bootstrap failed; retrying in 60s", { error: state.error }); setTimeout(boot, 60_000); }
  };
  void boot();
  // Also replaces a campaign that is about to end: bootstrap() finds or creates a usable one.
  setInterval(() => {
    if (state.ready) void bootstrap().catch((e) => log("fund budget check failed", { error: errMsg(e) }));
  }, 5 * 60_000).unref();

  /**
   * The donor's naira "arrives" at TestBank: the school's inbox gets a DKIM-signed credit
   * alert for exactly the pledged amount with the pledge reference, and the school's Teller
   * proves it and settles. Returns the settle tx and the matched USDC.
   */
  async function donate(pledgeId: bigint) {
    const p = await read.pledge(pledgeId);
    if (p.settled) throw new Error("This pledge has already been matched.");
    const campaign = await read.campaign(p.campaign_id);
    if (campaign.beneficiary !== school.publicKey()) throw new Error("That pledge isn't for the demo school.");
    // If this fails, the contract still matches whatever budget is left.
    await refill(p.campaign_id, matchOf(p.amount_kobo, campaign)).catch((e) => log("fund top-up before a donation failed", { error: errMsg(e) }));
    // The alert is dated after the pledge (the contract checks timestamp >= pledge time).
    const date = new Date(Math.max(Date.now(), (Number(p.created_at) + 1) * 1000));
    const eml = signCreditAlert({
      to: SCHOOL.alertAddress,
      amountKobo: p.amount_kobo,
      last4: String(SCHOOL.last4),
      senderName: "TESTBANK DONOR",
      narration: decodeReference(p.reference) ?? "",
      date,
    }, bankKey);
    const { inputs } = buildCreditInputs(eml, TESTBANK_CREDIT, modulus, { to: toSalt, name: 0n });
    const t0 = Date.now();
    const r = await prover.prove(circuit, inputs as unknown as InputMap);
    const proveMs = Date.now() - t0;
    const public_inputs: Buffer[] = [];
    for (let i = 0; i < r.publicInputs.length; i += 32) public_inputs.push(Buffer.from(r.publicInputs.subarray(i, i + 32)));
    const sent = await ops.submit(school.publicKey(), () => asSchool.settle({ pledge_id: pledgeId, circuit_id: net.circuits.testbankCredit, proof: Buffer.from(r.proof), public_inputs }));
    const after = await read.pledge(pledgeId);
    log("fund donation matched", { pledge: pledgeId.toString(), tx: sentHash(sent), usdc: Number(after.matched) / 1e7 });
    return { tx: sentHash(sent), matched: after.matched.toString(), proveMs };
  }

  return {
    state,
    info: () => ({
      ready: state.ready,
      error: state.error,
      campaignId: state.campaignId,
      contract: net.contracts.matchFund,
      sponsor: sponsor.publicKey(),
      school: { address: school.publicKey(), name: SCHOOL.name, bank: "TestBank", accountNumber: `00123${SCHOOL.last4}`.padStart(10, "0"), alertAddress: SCHOOL.alertAddress },
    }),
    donate,
    /** The naira a pledge asks for: what the donor's TestBank transfer must send. */
    amountOf: async (pledgeId: bigint) => (await read.pledge(pledgeId)).amount_kobo,
  };
}

export type Fund = Awaited<ReturnType<typeof startFund>>;
