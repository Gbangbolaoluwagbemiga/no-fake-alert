"use client";

import { clients } from "@nofakealert/sdk";
import { chain } from "./chain";
import { NET } from "./config";

/** Contract calls built for a passkey smart account: simulated here, signed and sponsored by the wallet. */
export const writer = () => clients(NET).escrow;

/**
 * Opens a deal on an ad. The contract picks the unique naira amount and the reference.
 * The passkey wallet returns only a tx hash, so the new deal id is found by reading the
 * newest deals for this taker and ad.
 */
export async function takeAd(submit: (tx: never) => Promise<string>, adId: number, taker: string, amount: bigint) {
  const before = Number(await chain.dealCount());
  const tx = await writer().take_ad({ ad_id: adId, taker, amount, recipient: undefined });
  const hash = await submit(tx as never);
  for (let attempt = 0; attempt < 10; attempt++) {
    const n = Number(await chain.dealCount());
    for (let i = n - 1; i >= before; i--) {
      const d = await chain.deal(i);
      if (d.payer === taker && d.ad_id === adId) return { dealId: d.id, hash };
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error("The deal was opened but couldn't be found yet. Check your deals in a moment.");
}

/** Arbitration calls (evidence) built the same way. */
export const arbitrationWriter = () => clients(NET).arbitration;
