import { Buffer } from "node:buffer";
import { readFile } from "node:fs/promises";
import type { CompiledCircuit, InputMap } from "@noir-lang/noir_js";
import { TESTBANK_CREDIT, TESTBANK_DEBIT } from "@nofakealert/bank-templates";
import { buildAlertInputs, initHasher, modulusFromKey, proveWasm } from "@nofakealert/prover";
import {
  DEAL_STATE_LABEL, decodeReference, formatAsset, formatDuration, formatNaira, humanError, parseAsset, stateName,
  type AdView, type DealView, type escrow,
} from "@nofakealert/sdk";

/** What the tools read. In production: the SDK reader over Stellar RPC. In tests: a fake. */
export interface Reader {
  ads(): Promise<AdView[]>;
  deal(id: bigint): Promise<DealView>;
  reputation(m: string): Promise<escrow.Reputation>;
  tellerLastSeen(m: string): Promise<bigint>;
  recentDeals(limit: number): Promise<DealView[]>;
}

/** What the write tools need: a signer-bound escrow client. Absent unless writes are enabled. */
export interface Writer {
  address: string;
  takeAd(adId: number, amount: bigint): Promise<string>;
  releaseWithProof(dealId: bigint, circuitId: string, proof: Uint8Array, publicInputs: Uint8Array): Promise<string>;
  claimPaid(dealId: bigint, circuitId: string, proof: Uint8Array, publicInputs: Uint8Array): Promise<string>;
  flagNotReceived(dealId: bigint): Promise<string>;
  escalate(dealId: bigint): Promise<string>;
}

export interface ProofFiles { creditCircuit: string; debitCircuit: string; bankKeyPem: string }

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
const fail = (e: unknown) => ({ content: [{ type: "text" as const, text: `Error: ${humanError(e)}` }], isError: true });

function describeDeal(d: DealView) {
  return {
    deal_id: d.id.toString(),
    state: DEAL_STATE_LABEL[stateName(d.state)],
    usdc: formatAsset(d.amount),
    naira_to_send: formatNaira(d.naira_kobo),
    reference: decodeReference(d.reference),
    recipient_bank: d.recipient.bank_id,
    recipient_account: `****${String(d.recipient.last4).padStart(4, "0")}`,
    merchant: d.merchant,
    payer: d.payer,
    pay_by: new Date(Number(d.pay_by) * 1000).toISOString(),
    released_by_proof: d.state === 3 && d.nullifiers.length > 0,
  };
}

export function tools(r: Reader, w: Writer | null, files: ProofFiles, appUrl = "https://no-fake-alert.vercel.app") {
  return {
    async list_ads({ min_usdc }: { min_usdc?: string | undefined }) {
      try {
        const min = min_usdc ? parseAsset(min_usdc) : 0n;
        const ads = (await r.ads()).filter((a) => a.active && a.side === 0 && a.liquidity >= a.min_amount && a.liquidity >= min);
        const rows = await Promise.all(ads.map(async (a) => {
          const rep = await r.reputation(a.merchant);
          return {
            ad_id: a.id,
            merchant: a.merchant,
            rate: `${formatNaira(a.rate_kobo)} per USDC`,
            available_usdc: formatAsset(a.liquidity),
            limits_usdc: `${formatAsset(a.min_amount)}-${formatAsset(a.max_amount)}`,
            bank: a.recipient.bank_id,
            proof_verified_trades: rep.verified_trades,
            teller: a.teller_signer ? "auto-release (Teller)" : "manual",
          };
        }));
        return text(rows.length ? JSON.stringify(rows, null, 2) : "No ads with liquidity right now.");
      } catch (e) { return fail(e); }
    },

    async deal_status({ deal_id }: { deal_id: string }) {
      try {
        const d = await r.deal(BigInt(deal_id));
        return text(JSON.stringify({ ...describeDeal(d), page: `${appUrl}/deal/${deal_id}`, receipt: d.state === 3 ? `${appUrl}/proof/${deal_id}` : null }, null, 2));
      } catch (e) { return fail(e); }
    },

    async merchant_summary({ merchant }: { merchant: string }) {
      try {
        const [ads, rep, seen, deals] = await Promise.all([r.ads(), r.reputation(merchant), r.tellerLastSeen(merchant), r.recentDeals(100)]);
        const mine = ads.filter((a) => a.merchant === merchant);
        const open = deals.filter((d) => d.merchant === merchant && d.state < 3);
        const ago = Number(seen) ? Math.floor(Date.now() / 1000) - Number(seen) : null;
        return text(JSON.stringify({
          merchant,
          ads: mine.map((a) => ({ ad_id: a.id, active: a.active, available_usdc: formatAsset(a.liquidity), locked_usdc: formatAsset(a.locked), rate: formatNaira(a.rate_kobo) })),
          reputation: {
            proof_verified_trades: rep.verified_trades,
            manual_releases: rep.manual_releases,
            volume_usdc: formatAsset(rep.volume),
            disputes: rep.disputes,
            disputes_lost: rep.disputes_lost,
            avg_open_to_release: rep.verified_trades ? formatDuration(Number(rep.release_secs_total) / rep.verified_trades) : null,
          },
          teller_last_seen: ago === null ? "never" : `${formatDuration(ago)} ago`,
          open_deals: open.map(describeDeal),
        }, null, 2));
      } catch (e) { return fail(e); }
    },

    async open_deal({ ad_id, amount_usdc }: { ad_id: number; amount_usdc: string }) {
      if (!w) return fail("Write tools are disabled. Set NFA_MCP_WRITE=1 and NFA_MCP_SECRET.");
      try {
        const tx = await w.takeAd(ad_id, parseAsset(amount_usdc));
        const d = (await r.recentDeals(10)).find((x) => x.payer === w.address && x.ad_id === ad_id && x.state === 0);
        return text(JSON.stringify({ tx, ...(d ? describeDeal(d) : {}), next: d ? `Send exactly ${formatNaira(d.naira_kobo)} with narration ${decodeReference(d.reference)}.` : "Deal opened." }, null, 2));
      } catch (e) { return fail(e); }
    },

    async submit_proof({ deal_id, eml_path, kind, to_salt, name_salt }: { deal_id: string; eml_path: string; kind: "credit" | "debit"; to_salt?: string | undefined; name_salt?: string | undefined }) {
      if (!w) return fail("Write tools are disabled. Set NFA_MCP_WRITE=1 and NFA_MCP_SECRET.");
      try {
        await initHasher();
        // The email is read from local disk and proven here; it is never sent anywhere.
        const eml = await readFile(eml_path, "utf8");
        const template = kind === "debit" ? TESTBANK_DEBIT : TESTBANK_CREDIT;
        const circuit = JSON.parse(await readFile(kind === "debit" ? files.debitCircuit : files.creditCircuit, "utf8")) as CompiledCircuit;
        const { inputs } = buildAlertInputs(eml, template, modulusFromKey(await readFile(files.bankKeyPem, "utf8")), { to: BigInt(to_salt ?? "0"), name: BigInt(name_salt ?? "0") });
        const p = await proveWasm(circuit, inputs as unknown as InputMap);
        const id = BigInt(deal_id);
        const tx = kind === "debit"
          ? await w.claimPaid(id, "tb_debit", p.proof, p.publicInputs)
          : await w.releaseWithProof(id, "tb_credit", p.proof, p.publicInputs);
        return text(JSON.stringify({ tx, deal: describeDeal(await r.deal(id)), proving_secs: ((p.witnessMs + p.proveMs) / 1000).toFixed(1) }, null, 2));
      } catch (e) { return fail(e); }
    },

    async raise_dispute({ deal_id }: { deal_id: string }) {
      if (!w) return fail("Write tools are disabled. Set NFA_MCP_WRITE=1 and NFA_MCP_SECRET.");
      try {
        const id = BigInt(deal_id);
        const d = await r.deal(id);
        const tx = d.locker === w.address ? await w.flagNotReceived(id) : await w.escalate(id);
        return text(JSON.stringify({ tx, deal: describeDeal(await r.deal(id)) }, null, 2));
      } catch (e) { return fail(e); }
    },
  };
}

export const TOOL_INFO = {
  list_ads: "List No Fake Alert ads that sell USDC for naira, with rate, available USDC, limits and each merchant's proof-verified trade count.",
  deal_status: "Status of a deal: state, exact naira amount to send, reference, recipient account (masked) and links to the deal page and proof receipt.",
  merchant_summary: "A merchant's ads, on-chain reputation (proof-verified trades, disputes), Teller liveness and open deals.",
  open_deal: "WRITE. Take an ad: locks the merchant's USDC into a new deal for the configured account. Returns the exact naira amount and reference to pay.",
  submit_proof: "WRITE. Prove a TestBank alert .eml from local disk (the email never leaves this machine) and submit it: credit releases the deal, debit claims payment.",
  raise_dispute: "WRITE. As the locker, flag 'not received' (bonded). Otherwise escalate a stalled payment claim to an arbiter.",
} as const;

