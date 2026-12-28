import { describe, expect, it } from "vitest";
import type { CampaignView } from "@nofakealert/sdk";
import { BUDGET, matchOf, refillAmount, usableCampaign } from "../src/fund-budget";

const U = 10_000_000n;
const now = 1_800_000_000;
const campaign = (o: Partial<CampaignView> = {}) =>
  ({ sponsor: "GSPONSOR", closed: false, deadline: BigInt(now + 10 * 24 * 3600), budget: 0n, rate_kobo: 160_000n, match_bps: 10_000, ...o }) as CampaignView;

describe("match fund budget", () => {
  it("refills an empty or low campaign back to the target, and leaves a healthy one alone", () => {
    expect(refillAmount(0n)).toBe(150n * U);
    expect(refillAmount(49n * U)).toBe(101n * U);
    expect(refillAmount(BUDGET.low)).toBe(0n);
    expect(refillAmount(150n * U)).toBe(0n);
  });
  it("covers a donation bigger than the whole budget", () => {
    const need = matchOf(1_000_000_00n, campaign());
    expect(need).toBe(625n * U);
    const budget = 150n * U;
    expect(budget + refillAmount(budget, need) - need).toBe(BUDGET.target);
  });
  it("matches at the campaign's rate and percentage", () => {
    expect(matchOf(16_000_00n, campaign())).toBe(10n * U);
    expect(matchOf(16_000_00n, campaign({ match_bps: 5_000 }))).toBe(5n * U);
  });
  it("keeps the sponsor's campaign even with nothing left, but not a closed, ending or foreign one", () => {
    expect(usableCampaign(campaign(), "GSPONSOR", now)).toBe(true);
    expect(usableCampaign(campaign({ closed: true }), "GSPONSOR", now)).toBe(false);
    expect(usableCampaign(campaign({ deadline: BigInt(now + 3600) }), "GSPONSOR", now)).toBe(false);
    expect(usableCampaign(campaign(), "GOTHER", now)).toBe(false);
  });
});
