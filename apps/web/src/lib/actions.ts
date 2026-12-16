"use client";

import { clients, type escrow } from "@nofakealert/sdk";
import { chain } from "./chain";
import { NET } from "./config";

/** Contract calls built for a passkey smart account: simulated here, signed and sponsored by the wallet. */
export const writer = () => clients(NET).escrow;

/**
 * Opens a deal on an ad. The contract picks the unique naira amount and the reference.
 * Sell ads need `recipient`: the taker's own account, where the merchant sends naira (T34).
 * The passkey wallet returns only a tx hash, so the new deal id is found by reading the
 * newest deals for this taker and ad.
 */
export async function takeAd(submit: (tx: never) => Promise<string>, adId: number, taker: string, amount: bigint, recipient?: escrow.NairaRecipient) {
  const before = Number(await chain.dealCount());
  const tx = await writer().take_ad({ ad_id: adId, taker, amount, recipient });
  const hash = await submit(tx as never);
  for (let attempt = 0; attempt < 10; attempt++) {
    const n = Number(await chain.dealCount());
    for (let i = n - 1; i >= before; i--) {
      const d = await chain.deal(i);
      if ((d.payer === taker || d.locker === taker) && d.ad_id === adId) return { dealId: d.id, hash };
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error("The deal was opened but couldn't be found yet. Check your deals in a moment.");
}

/** Arbitration calls (evidence) built the same way. */
export const arbitrationWriter = () => clients(NET).arbitration;

/** Naira Match Fund calls (pledge, settle), sponsored by the relayer like escrow calls. */
export const fundWriter = () => clients(NET).matchFund;

/** Pledges a donation and returns its id, found like takeAd finds the new deal. */
export async function pledge(submit: (tx: never) => Promise<string>, campaignId: number, donor: string, amountKobo: bigint) {
  const before = Number(await chain.pledgeCount());
  const tx = await fundWriter().pledge({ campaign_id: campaignId, donor, amount_kobo: amountKobo });
  const hash = await submit(tx as never);
  for (let attempt = 0; attempt < 10; attempt++) {
    const n = Number(await chain.pledgeCount());
    for (let i = n - 1; i >= before; i--) {
      const p = await chain.pledge(i);
      if (p.donor === donor && p.campaign_id === campaignId && p.amount_kobo === amountKobo) return { pledgeId: p.id, hash };
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error("The pledge was recorded but couldn't be found yet. Try again in a moment.");
}
