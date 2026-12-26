import type { AdView } from "@nofakealert/sdk";

/** What the migration needs of the replaced escrow; every call is signed by the desk's merchant. */
export interface OldEscrow {
  ads(): Promise<AdView[]>;
  pause(adId: number): Promise<string>;
  withdrawLiquidity(adId: number, amount: bigint): Promise<string>;
  withdrawReserve(adId: number, amount: bigint): Promise<string>;
}

/**
 * Takes the desk's free funds out of its ads on an escrow a release replaced. The escrow can't be
 * upgraded, so a new release is a new contract and the old ads' liquidity stays behind. EURC in
 * particular can't be bought on testnet, so the new ad depends on getting it back.
 *
 * Pauses each ad first, so nobody opens a deal there that no proof can release any more. Funds
 * locked in open deals stay until those deals are refunded. One failing ad doesn't stop the rest,
 * and a second run finds nothing left to do. Returns the ids of the ads it emptied.
 */
export async function retireOldAds(old: OldEscrow, merchant: string, log: (msg: string, data?: Record<string, unknown>) => void): Promise<number[]> {
  const emptied: number[] = [];
  for (const ad of await old.ads()) {
    if (ad.merchant !== merchant || (!ad.active && ad.liquidity === 0n && ad.bond_reserve === 0n)) continue;
    try {
      if (ad.active) await old.pause(ad.id);
      const txs: string[] = [];
      if (ad.liquidity > 0n) txs.push(await old.withdrawLiquidity(ad.id, ad.liquidity));
      if (ad.bond_reserve > 0n) txs.push(await old.withdrawReserve(ad.id, ad.bond_reserve));
      emptied.push(ad.id);
      log("ad on the replaced escrow retired", { ad: ad.id, amount: Number(ad.liquidity + ad.bond_reserve) / 1e7, txs });
    } catch (e) {
      log("couldn't retire an ad on the replaced escrow", { ad: ad.id, error: String((e as Error)?.message ?? e).slice(0, 200) });
    }
  }
  return emptied;
}
