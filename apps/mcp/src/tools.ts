import { Buffer } from "node:buffer";
import { readFile } from "node:fs/promises";
import type { CompiledCircuit, InputMap } from "@noir-lang/noir_js";
import { TESTBANK_CREDIT, TESTBANK_DEBIT } from "@nofakealert/bank-templates";
import { buildAlertInputs, initHasher, modulusFromKey, proveWasm } from "@nofakealert/prover";
import {
  DEAL_STATE_LABEL, bytesToHex, decodeReference, formatAsset, formatDuration, formatNaira, humanError, orderIdFor, parseAsset, stateName,
  type AdView, type DealView, type escrow, type OrderRequest, type OrderView, type ReceiptBytes, type ReceiptCheck,
} from "@nofakealert/sdk";

/** A receipt as the NFA API serves it: bytes only. The API is not trusted; the chain decides. */
export interface StoredReceipt { id: string; circuit: string; proof: string; publicInputs: string; createdAt: string; sameAlert: string[] }

/** What the tools read. In production: the SDK reader over Stellar RPC. In tests: a fake. */
export interface Reader {
  ads(): Promise<AdView[]>;
  deal(id: bigint): Promise<DealView>;
  reputation(m: string): Promise<escrow.Reputation>;
  tellerLastSeen(m: string): Promise<bigint>;
  recentDeals(limit: number): Promise<DealView[]>;
  /** A platform order on nfa_attest (read-only simulation). */
  order(platform: string, orderId: string): Promise<OrderView>;
  /** Receipt bytes from the NFA API, by id. */
  receipt(id: string): Promise<StoredReceipt>;
  /** Re-checks receipt bytes against nfa_verifier, nfa_registry and the nullifier set. */
  checkReceipt(r: ReceiptBytes): Promise<ReceiptCheck>;
}

/** What the write tools need: a signer-bound escrow client. Absent unless writes are enabled. */
export interface Writer {
  address: string;
  takeAd(adId: number, amount: bigint): Promise<string>;
  releaseWithProof(dealId: bigint, circuitId: string, proof: Uint8Array, publicInputs: Uint8Array): Promise<string>;
  claimPaid(dealId: bigint, circuitId: string, proof: Uint8Array, publicInputs: Uint8Array): Promise<string>;
  flagNotReceived(dealId: bigint): Promise<string>;
  escalate(dealId: bigint): Promise<string>;
  /** Opens an nfa_attest order with this key as the platform. */
  openOrder(r: OrderRequest): Promise<{ order: OrderView; tx: string }>;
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
    late_alerts_until: new Date(Number(d.terms.refund_after) * 1000).toISOString(),
    released_by_proof: d.state === 3 && d.nullifiers.length > 0,
  };
}

const ORDER_STATUS_LABEL = { Open: "Waiting for payment", Verified: "Payment proven", Cancelled: "Cancelled" } as const;
const iso = (secs: bigint | number) => new Date(Number(secs) * 1000).toISOString();
const ZERO = /^0*$/;

function describeOrder(o: OrderView) {
  const expired = o.statusName === "Open" && Date.now() / 1000 > Number(o.expires_at);
  return {
    order_id: o.id,
    platform: o.platform,
    status: expired ? "Expired (no proof arrived in time)" : ORDER_STATUS_LABEL[o.statusName],
    // The one field a platform's release logic needs. Only true after Stellar verified a proof.
    payment_proven: o.statusName === "Verified",
    naira_to_send: formatNaira(o.amount_kobo),
    reference: o.referenceText,
    recipient_bank: o.bank_id,
    recipient_account: `****${String(o.recipient_last4).padStart(4, "0")}`,
    binds_recipient_inbox: !ZERO.test(bytesToHex(o.recipient_email_hash)),
    opened: iso(o.created_at),
    expires: iso(o.expires_at),
  };
}

/** A receipt link (…/r/<id>) or a bare id → the 20-hex id, or null. */
export function receiptIdFrom(s: string): string | null {
  const m = /(?:^|\/r\/)([0-9a-f]{20})(?:[/?#]|$)/.exec(s.trim());
  return m ? m[1]! : null;
}

export function tools(r: Reader, w: Writer | null, files: ProofFiles, appUrl = "https://no-fake-alert.vercel.app") {
  return {
    ...extraTools(r, w, appUrl),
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

function extraTools(r: Reader, w: Writer | null, appUrl: string) {
  const resolveId = async (order_id?: string, order_ref?: string) => {
    if (order_id) return order_id.replace(/^0x/, "").toLowerCase();
    if (order_ref) return orderIdFor(order_ref);
    throw new Error("Give order_id (64 hex) or order_ref (your platform's own order reference).");
  };
  return {
    async order_status({ platform, order_id, order_ref }: { platform: string; order_id?: string | undefined; order_ref?: string | undefined }) {
      try {
        const id = await resolveId(order_id, order_ref);
        const o = await r.order(platform, id);
        return text(JSON.stringify(describeOrder(o), null, 2));
      } catch (e) { return fail(e); }
    },

    async check_receipt({ receipt }: { receipt: string }) {
      const id = receiptIdFrom(receipt);
      if (!id) return fail("That isn't a receipt link or id. A receipt link looks like https://no-fake-alert.vercel.app/r/<20 hex characters>.");
      try {
        let stored: StoredReceipt;
        try { stored = await r.receipt(id); } catch { return fail("No such receipt. A receipt link that doesn't open proves nothing, so don't release anything."); }
        const c = await r.checkReceipt({ circuit: stored.circuit, proof: Buffer.from(stored.proof, "base64"), publicInputs: Buffer.from(stored.publicInputs, "base64") });
        if (!c.ok) return text(JSON.stringify({ receipt: id, verdict: "NOT a valid proof", reason: c.reason, advice: "Treat the payment as unproven." }, null, 2));
        const f = c.facts;
        const shown = stored.sameAlert.length;
        const demoBank = f.bankId === "TESTBANK";
        const verdict = demoBank ? "Demo receipt (TestBank): not proof of a real payment"
          : !c.keyRegistered ? "Proof checks out, but the bank key isn't registered for that date" : "Genuine bank alert, proven on Stellar";
        const advice = [
          demoBank && "TestBank is a fictional bank: the NFA site signs TestBank alerts for anyone, for any amount. Never release real money against it.",
          !c.keyRegistered && "Don't rely on it: the signing key isn't one Stellar's registry accepts for this bank at that time.",
          shown > 1 && `This alert has ${shown} receipts. If more than one person was shown it, one alert may be covering several trades.`,
          c.alertSpent && "This alert has already paid an order or deal on NFA's contracts.",
          "Check the amount, account digits and time match what you expected before you release.",
        ].filter(Boolean);
        return text(JSON.stringify({
          receipt: id,
          page: `${appUrl}/r/${id}`,
          verdict,
          bank: f.bankId,
          kind: f.kind,
          amount: formatNaira(f.amountKobo),
          account: f.showsAccount ? `****${f.accountLast4}` : "not shown: this bank's proofs hide whose account it is",
          account_role: f.kind === "debit" ? "sent to" : "received into",
          alert_time: iso(f.timestamp),
          reference: f.reference,
          bank_key_registered: c.keyRegistered,
          receipts_for_this_alert: shown,
          alert_already_used_on_chain: c.alertSpent,
          advice,
        }, null, 2));
      } catch (e) { return fail(e); }
    },

    async open_order(a: { order_ref?: string | undefined; order_id?: string | undefined; bank_id: string; recipient_last4: number; recipient_email_hash?: string | undefined; amount_naira: string; add_offset: boolean; expires_in_secs: number }) {
      if (!w) return fail("Write tools are disabled. Set NFA_MCP_WRITE=1 and NFA_MCP_SECRET.");
      try {
        const orderId = await resolveId(a.order_id, a.order_ref);
        const { order, tx } = await w.openOrder({
          orderId, bankId: a.bank_id, recipientLast4: a.recipient_last4, recipientEmailHash: a.recipient_email_hash,
          amountKobo: parseAsset(a.amount_naira, 2), addOffset: a.add_offset, expiresIn: a.expires_in_secs,
        });
        return text(JSON.stringify({
          tx, ...describeOrder(order),
          next: `Tell the buyer to send exactly ${formatNaira(order.amount_kobo)}${order.referenceText ? ` (narration ${order.referenceText}, optional)` : ""}. Release once order_status shows payment_proven: true.`,
        }, null, 2));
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
  order_status: "Status of a P2P platform's order on nfa_attest: whether Stellar has verified a proof of the bank's credit alert (payment_proven), the exact naira amount, reference, recipient (masked) and expiry. Give the platform's address and either the 64-hex order_id or the platform's own order_ref.",
  check_receipt: "Check an alert receipt link (…/r/<id>) a trader was sent. Re-verifies the proof against Stellar (the receipt store is not trusted) and says what it proves: bank, amount, account digits, time, and whether the same alert was shown to several people.",
  open_order: "WRITE. Open an order on nfa_attest as the configured key's platform: Stellar watches for a proof that exactly this naira amount reached this recipient. Returns the unique amount to tell the buyer.",
  raise_dispute: "WRITE. As the locker, flag 'not received' (bonded). Otherwise escalate a stalled payment claim to an arbiter.",
} as const;

