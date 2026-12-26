/**
 * Limits how many unpaid deals one buyer can hold open through the fee relayer (T55). Taking a
 * buy ad costs the taker nothing, yet locks the merchant's stablecoin until the pay window and
 * its grace end, so without a limit one person could tie up an ad with deals they never pay.
 */

/** Unpaid deals one address may hold open at a time. A paid or refunded deal frees its place. */
export const MAX_UNPAID_DEALS = 3;

/** An unpaid deal can't outlive the contract's maximum pay window plus grace (24 h each). */
const MAX_AGE_MS = 48 * 60 * 60_000;
const FUNDED = 0;

export interface UnpaidDealDeps {
  /** Deals the indexer saw this address open as the payer, newest first. */
  openedBy: (payer: string) => Promise<Array<{ dealId: string; at: number }>>;
  /** The deal as the ledger has it now. */
  deal: (id: string) => Promise<{ state: number; payer: string }>;
}

export function unpaidDealLimit(deps: UnpaidDealDeps, max = MAX_UNPAID_DEALS, now = () => Date.now()) {
  /** Deals just opened through this relayer, which the indexer may not have stored yet. */
  const recent = new Map<string, Array<{ dealId: string; at: number }>>();
  const inFlight = new Map<string, number>();

  async function unpaid(payer: string): Promise<number> {
    const fresh = (d: { at: number }) => now() - d.at < MAX_AGE_MS;
    const mine = (recent.get(payer) ?? []).filter(fresh);
    if (mine.length) recent.set(payer, mine); else recent.delete(payer);
    const ids = new Set([...mine, ...(await deps.openedBy(payer)).filter(fresh)].map((d) => d.dealId));
    const deals = await Promise.all([...ids].map((id) => deps.deal(id)));
    // In a sell deal the taker locks their own funds and the merchant pays, so it never counts.
    return deals.filter((d) => d.state === FUNDED && d.payer === payer).length;
  }

  return {
    /**
     * Runs `open` (which returns the new deal's id, if known) unless this address already has
     * `max` unpaid deals, counting the ones still being submitted. Returns null when refused.
     */
    async run<T extends { dealId?: string }>(payer: string, open: () => Promise<T>): Promise<T | null> {
      const waiting = inFlight.get(payer) ?? 0;
      inFlight.set(payer, waiting + 1);
      try {
        if (waiting + (await unpaid(payer)) >= max) return null;
        const r = await open();
        if (r.dealId) recent.set(payer, [...(recent.get(payer) ?? []), { dealId: r.dealId, at: now() }]);
        return r;
      } finally {
        const left = (inFlight.get(payer) ?? 1) - 1;
        if (left > 0) inFlight.set(payer, left); else inFlight.delete(payer);
      }
    },
  };
}
