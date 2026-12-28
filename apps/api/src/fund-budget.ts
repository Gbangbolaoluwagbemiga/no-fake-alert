import type { CampaignView } from "@nofakealert/sdk";
import { UNIT } from "./stellar";

/**
 * When the match fund's demo sponsor refills its campaign, and by how much. The demo drains
 * its own budget (every browser-test run donates), and an empty campaign refuses to settle a
 * donor who has already paid, so the budget is checked on a timer and before each donation.
 */
export const BUDGET = {
  target: 150n * UNIT,
  low: 50n * UNIT,
  /** Keep a campaign open at least this long; otherwise start a fresh one. */
  minRemainingSecs: 2 * 24 * 3600,
};

/** USDC units a donation of `kobo` asks the sponsor for; mirrors `match_for` in the contract. */
export const matchOf = (kobo: bigint, c: Pick<CampaignView, "rate_kobo" | "match_bps">) =>
  (kobo * UNIT * BigInt(c.match_bps)) / (c.rate_kobo * 10_000n);

/** What to add so that `need` can be matched in full and the campaign stays above the low mark; 0 if it already does. */
export function refillAmount(budget: bigint, need = 0n): bigint {
  return budget >= need + BUDGET.low ? 0n : need + BUDGET.target - budget;
}

/** The sponsor's campaign to keep using. An empty budget doesn't rule it out: it gets refilled. */
export function usableCampaign(c: CampaignView, sponsor: string, nowSecs: number): boolean {
  return c.sponsor === sponsor && !c.closed && c.deadline > BigInt(nowSecs + BUDGET.minRemainingSecs);
}
