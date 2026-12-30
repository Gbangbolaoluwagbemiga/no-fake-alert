"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";

/**
 * English and Nigerian Pidgin (pcm). The Pidgin strings were written for this app and are
 * awaiting review by a native speaker (the owner); see docs/DECISIONS.md D-026. Keys are
 * grouped by screen. Anything missing in pcm falls back to English, so a half-translated
 * screen never shows a key.
 */
export type Lang = "en" | "pcm";

const en = {
  "nav.platforms": "For platforms",
  "nav.market": "Market",
  "nav.merchant": "Merchant",
  "nav.testbank": "TestBank",
  "nav.proofs": "Proofs",
  "nav.disputes": "Disputes",
  "nav.banks": "Banks",
  "nav.fund": "Fund",
  "nav.developers": "Developers",
  "nav.verify": "Verify an alert",
  "nav.stats": "Stats",
  "nav.reference": "Reference app",
  "nav.arbiter": "Arbiter",
  "lang.label": "Language",

  "hero.badge": "Proof of naira payment for every P2P platform, on Stellar",
  "hero.title": "Fake alerts end here.",
  "hero.sub": "An order is marked paid only when a zero-knowledge proof of the bank's own signed alert email checks out on Stellar. One alert pays one order, on every platform. No screenshots, no spoofed SMS, no shared bank logins.",
  "hero.p1": "Platforms keep their own escrow",
  "hero.p2": "Teller proves alerts 24/7",
  "hero.p3": "Email never leaves your device",

  "market.kicker": "Reference app · testnet",
  "market.title.buy": "Buy USDC. Pay naira. Get proof.",
  "market.title.sell": "Sell USDC. Get naira. Keep control.",
  "market.sub.buy": "Every ad is backed by USDC already locked in the escrow. You send naira; the merchant's bank alert is proven on Stellar and the USDC is released to you. An edited or forged alert fails the check.",
  "market.sub.sell": "You lock USDC in the escrow; the merchant pays naira to your account and must prove the debit on-chain. You release when the money lands. If you say it didn't, the merchant has to win before an arbiter.",
  "market.tab.buy": "Buy USDC",
  "market.tab.sell": "Sell USDC",
  "market.search": "Search merchant",
  "market.live": "Live Tellers only",
  "market.offline": "Showing offline Tellers",
  "market.buy": "Buy",
  "market.sell": "Sell",
  "market.rate": "Indicative only: CBN official rate {rate} per US dollar ({date}), Central Bank of Nigeria. Not a quote, and never used on-chain.",
  "market.empty": "No ads with a live Teller right now.",

  "buy.title": "Buy USDC",
  "buy.youGet": "You get",
  "buy.youPay": "You pay about",
  "buy.unique": "The contract adds a small unique amount so your payment can be matched exactly. You'll see the final amount next.",
  "buy.lock": "Lock USDC and open deal",
  "buy.signin": "Sign in with a passkey to open a deal. No seed phrase, no XLM.",
  "sell.title": "Sell USDC",
  "sell.youLock": "You lock",
  "sell.youGet": "You receive about",
  "sell.wallet": "In your wallet",
  "sell.faucet": "Get test USDC",

  "deal.send": "Send exactly",
  "deal.for": "for",
  "deal.locked": "already locked in the escrow for you. The odd naira is on purpose: it's how your payment is matched.",
  "deal.narration": "Paste the reference into your transfer's narration. If your bank cuts it off, the exact amount still matches your deal.",
  "deal.payTitle": "Pay with TestBank",
  "deal.fake": "Try a fake alert",
};

export type Key = keyof typeof en;

const pcm: Partial<Record<Key, string>> = {
  "nav.proofs": "Proof dem",
  "nav.verify": "Check alert",
  "nav.stats": "Numbers",
  "nav.disputes": "Palava",
  "nav.banks": "Bank dem",
  "lang.label": "Language",

  "hero.badge": "Proof say naira don land, for every P2P platform, for Stellar",
  "hero.title": "Fake alert don end.",
  "hero.sub": "Order no go show say e don pay unless proof of di bank im own signed alert email pass check for Stellar. One alert, one order, for every platform. No screenshot, no fake SMS, nobody go share bank login.",
  "hero.p1": "Platform still hold im own escrow",
  "hero.p2": "Teller dey check alert day and night",
  "hero.p3": "Your email no dey comot your phone",

  "market.title.buy": "Buy USDC. Pay naira. Collect proof.",
  "market.title.sell": "Sell USDC. Collect naira. Your money still dey your hand.",
  "market.sub.buy": "Every ad get USDC wey don lock for escrow already. You send naira; Stellar go check di merchant bank alert, then release di USDC give you. Alert wey dem edit or forge no go pass di check.",
  "market.sub.sell": "You go lock USDC for escrow; di merchant go pay naira enter your account and prove di debit for chain. When di money land, you release am. If you talk say e no land, di merchant must win am for arbiter front.",
  "market.search": "Find merchant",
  "market.live": "Only Teller wey dey online",
  "market.offline": "Dey show offline Teller too",
  "market.rate": "Na just guide: CBN official rate na {rate} per dollar ({date}), from Central Bank of Nigeria. E no be price, and e no dey enter chain.",
  "market.empty": "No ad wey get online Teller now.",

  "buy.youGet": "You go get",
  "buy.youPay": "You go pay like",
  "buy.unique": "Di contract go add small extra naira so dem fit match your payment exactly. You go see di final amount for next page.",
  "buy.lock": "Lock USDC, open deal",
  "buy.signin": "Sign in with passkey to open deal. No seed phrase, no XLM.",
  "sell.youLock": "You dey lock",
  "sell.youGet": "You go collect like",
  "sell.wallet": "For your wallet",
  "sell.faucet": "Collect test USDC",

  "deal.send": "Send exactly dis amount",
  "deal.for": "for",
  "deal.locked": "wey don lock for escrow for you already. Di odd naira na on purpose: na im dem take match your payment.",
  "deal.narration": "Paste di reference for your transfer narration. If your bank cut am, di exact amount still go match your deal.",
  "deal.payTitle": "Pay with TestBank",
  "deal.fake": "Try fake alert",
};

export const DICTS: Record<Lang, Partial<Record<Key, string>>> = { en, pcm };

const STORAGE = "nfa.lang";
const listeners = new Set<() => void>();
const read = (): Lang => (typeof localStorage !== "undefined" && localStorage.getItem(STORAGE) === "pcm" ? "pcm" : "en");

export function setLang(l: Lang) {
  localStorage.setItem(STORAGE, l);
  listeners.forEach((f) => f());
}

/** Looks up a key in `lang`, falling back to English, and fills {placeholders}. */
export function translate(lang: Lang, key: Key, vars?: Record<string, string>): string {
  const s = DICTS[lang][key] ?? en[key];
  return vars ? s.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? `{${k}}`) : s;
}

/** The current language. The server render is always English; the saved choice applies after hydration. */
export function useLang(): Lang {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
    read,
    () => "en",
  );
}

export function useT() {
  const lang = useLang();
  useEffect(() => { document.documentElement.lang = lang === "pcm" ? "pcm" : "en"; }, [lang]);
  return useCallback((key: Key, vars?: Record<string, string>) => translate(lang, key, vars), [lang]);
}
