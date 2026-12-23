import type { Log } from "./desk";
import { errMsg } from "./err";

/**
 * Indicative naira rate, shown next to ads so buyers can spot a bad rate (CLAUDE.md 4.10 #8).
 * Source: the Central Bank of Nigeria's official rates feed. It is display-only and never
 * used on-chain. There's no fallback to parallel-market quotes: showing those has drawn
 * regulator pressure in Nigeria, and a missing rate is better than an unofficial one.
 */
export const CBN_RATES_URL = "https://www.cbn.gov.ng/api/GetAllExchangeRates";
const REFRESH_MS = 6 * 3600_000;

export interface CbnRow { currency: string; ratedate: string; buyingrate: string; centralrate: string; sellingrate: string }
export interface IndicativeRate {
  source: string;
  url: string;
  /** The CBN's rate date (YYYY-MM-DD). */
  date: string;
  /** Kobo per US dollar at the CBN central rate. */
  centralKobo: number;
  fetchedAt: string;
}

/** The newest US dollar row, as kobo per dollar. Null when the feed has no usable row. */
export function latestUsd(rows: CbnRow[]): { date: string; centralKobo: number } | null {
  let best: CbnRow | null = null;
  for (const r of rows) {
    if (r?.currency?.trim().toUpperCase() !== "US DOLLAR" || !/^\d{4}-\d{2}-\d{2}$/.test(r.ratedate ?? "")) continue;
    if (!best || r.ratedate > best.ratedate) best = r;
  }
  if (!best) return null;
  const naira = Number(best.centralrate);
  if (!Number.isFinite(naira) || naira <= 0 || naira > 1_000_000) return null;
  return { date: best.ratedate, centralKobo: Math.round(naira * 100) };
}

export function startRate(log: Log, fetcher: typeof fetch = fetch) {
  let current: IndicativeRate | null = null;
  const refresh = async () => {
    try {
      const r = await fetcher(CBN_RATES_URL, { headers: { "user-agent": "nfa-rate/1.0" }, signal: AbortSignal.timeout(60_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const usd = latestUsd((await r.json()) as CbnRow[]);
      if (!usd) throw new Error("no US dollar row");
      current = { source: "Central Bank of Nigeria, official central rate", url: "https://www.cbn.gov.ng/rates/ExchRateByCurrency.html", ...usd, fetchedAt: new Date().toISOString() };
      log("indicative rate refreshed", { date: usd.date, naira: usd.centralKobo / 100 });
    } catch (e) {
      log("indicative rate refresh failed", { error: errMsg(e) });
    }
  };
  void refresh();
  setInterval(() => void refresh(), REFRESH_MS).unref();
  return { get: () => current, refresh };
}

export type RateService = ReturnType<typeof startRate>;
