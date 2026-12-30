"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, BadgeCheck, Bot, Clock, Layers, Loader2, Search, ShieldCheck, Zap } from "lucide-react";
import { toast } from "sonner";
import { TESTNET, assetSymbol, formatAsset, formatDuration, formatNaira, maxUniqueOffset, nairaFor, parseAsset, shortAddress, type AdView } from "@nofakealert/sdk";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { LoadError, neverLoaded } from "@/components/app/load-error";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ConnectButton } from "@/components/app/connect-button";
import { chain, useAds, usdcBalance } from "@/lib/chain";
import { api, useDesk, useRate } from "@/lib/api";
import { useWallet } from "@/lib/wallet";
import { takeAd } from "@/lib/actions";
import { sellerProfile, sellerRecipient } from "@/lib/seller";
import { cn } from "@/lib/utils";

function useMerchantInfo(merchants: string[]) {
  return useQuery({
    queryKey: ["merchant-info", merchants.join(",")],
    queryFn: async () => {
      const now = Date.now() / 1000;
      const rows = await Promise.all(
        merchants.map(async (m) => {
          const [rep, seen] = await Promise.all([chain.reputation(m), chain.tellerLastSeen(m)]);
          return [m, { rep, tellerLive: Number(seen) > 0 && now - Number(seen) < 20 * 60, seen: Number(seen) }] as const;
        }),
      );
      return Object.fromEntries(rows);
    },
    enabled: merchants.length > 0,
    refetchInterval: 30_000,
  });
}

const TIER_NAMES = ["Untiered", "Starter", "Verified", "Pro"];

/** Staking tier per ad, read from the escrow (bond reserve staked -> per-deal cap). */
function useTiers(ids: number[]) {
  return useQuery({
    queryKey: ["ad-tiers", ids.join(",")],
    queryFn: async () => Object.fromEntries(await Promise.all(ids.map(async (id) => [id, await chain.adTier(id)] as const))),
    enabled: ids.length > 0,
    refetchInterval: 60_000,
  });
}

export function MarketView() {
  const ads = useAds();
  const desk = useDesk();
  const rate = useRate();
  const [q, setQ] = useState("");
  // Default: only merchants whose Teller proved it's running recently. An ad whose Teller is
  // offline (e.g. a laptop that ran `docker compose` and was shut) can't auto-release.
  const [showOffline, setShowOffline] = useState(false);
  const [buying, setBuying] = useState<AdView | null>(null);
  const [selling, setSelling] = useState<AdView | null>(null);
  // 0 = the user buys USDC (merchant's liquidity is locked); 1 = the user sells USDC (they lock it, the merchant pays naira).
  const [side, setSide] = useState<0 | 1>(0);

  const active = useMemo(() => (ads.data ?? []).filter((a) => a.active && a.side === side && (side === 1 || a.liquidity >= a.min_amount)), [ads.data, side]);
  const merchants = useMemo(() => [...new Set(active.map((a) => a.merchant))].sort(), [active]);
  const info = useMerchantInfo(merchants);
  const tiers = useTiers(useMemo(() => active.map((a) => a.id), [active]));
  const tierOf = (a: AdView) => tiers.data?.[a.id]?.tier ?? 0;

  const list = active
    .filter((a) => showOffline || !info.data || info.data[a.merchant]?.tellerLive || a.merchant === desk.data?.merchant || a.id === desk.data?.cloud?.adId)
    .filter((a) => !q || a.merchant.toLowerCase().includes(q.toLowerCase()) || (desk.data?.merchant === a.merchant && "demo desk".includes(q.toLowerCase())))
    // Ranking: the demo desk first, then staking tier, then proof-verified trades, then the better rate.
    .sort((a, b) => {
      const da = a.merchant === desk.data?.merchant, db = b.merchant === desk.data?.merchant;
      if (da !== db) return da ? -1 : 1;
      if (tierOf(a) !== tierOf(b)) return tierOf(b) - tierOf(a);
      const va = info.data?.[a.merchant]?.rep.verified_trades ?? 0, vb = info.data?.[b.merchant]?.rep.verified_trades ?? 0;
      if (va !== vb) return vb - va;
      return Number(a.rate_kobo - b.rate_kobo);
    });

  return (
    <div className="relative">
      <div className="bg-aurora absolute inset-x-0 top-0 -z-10 h-80" />
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 sm:py-14">
        <div className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-[0.2em] text-verified">Reference app · testnet</p>
            <h1 className="font-display text-4xl font-semibold sm:text-5xl">{side === 0 ? "Buy USDC. Pay naira. Get proof." : "Sell USDC. Get naira. Keep control."}</h1>
            <p className="mt-3 max-w-2xl text-muted-foreground">
              {side === 0 ? "Every ad is backed by USDC already locked in the escrow. You send naira; the merchant's bank alert is proven on Stellar and the USDC is released to you. An edited or forged alert fails the check." : "You lock USDC in the escrow; the merchant pays naira to your account and must prove the debit on-chain. You release when the money lands. If you say it didn't, the merchant has to win before an arbiter."}
            </p>
            <div role="tablist" aria-label="Direction" className="mt-5 inline-flex rounded-full border bg-card/70 p-1">
              {["Buy USDC", "Sell USDC"].map((label, i) => (
                <button key={label} role="tab" aria-selected={side === i} onClick={() => setSide(i as 0 | 1)}
                  className={cn("rounded-full px-4 py-1.5 text-sm font-medium transition-colors", side === i ? "bg-verified text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex w-full flex-wrap gap-2 sm:w-auto">
            <div className="relative min-w-40 flex-1 sm:flex-none">
              <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search merchant" className="w-full pl-9 sm:w-48" />
            </div>
            <Button variant={showOffline ? "default" : "outline"} onClick={() => setShowOffline((v) => !v)} className="gap-2" aria-pressed={showOffline}><Bot /> {showOffline ? "Showing offline Tellers" : "Live Tellers only"}</Button>
          </div>
        </div>

        {rate.data && (
          <p className="mt-6 text-xs text-muted-foreground">
            <a className="hover:text-foreground hover:underline" href={rate.data.url} target="_blank" rel="noreferrer">
              Indicative only: CBN official rate {formatNaira(BigInt(rate.data.centralKobo))} per US dollar ({rate.data.date}), Central Bank of Nigeria. Not a quote, and never used on-chain.
            </a>
          </p>
        )}

        <div className="mt-10 grid gap-4">
          {ads.isLoading && !neverLoaded(ads) && Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-36 rounded-3xl" />)}
          {neverLoaded(ads) && <LoadError what="the ads" onRetry={() => void ads.refetch()} />}
          {ads.data && list.length === 0 && (
            <div className="rounded-3xl border border-dashed p-12 text-center text-muted-foreground">No ads with a live Teller right now.{!showOffline && " Try showing offline Tellers."}</div>
          )}
          <AnimatePresence>
            {list.map((ad, i) => {
              const mi = info.data?.[ad.merchant];
              const isCloud = desk.data?.cloud?.adId === ad.id;
              const isDesk = desk.data?.merchant === ad.merchant || isCloud;
              const sym = assetSymbol(TESTNET, ad.asset);
              const tier = tiers.data?.[ad.id];
              const avg = mi && mi.rep.verified_trades > 0 ? Number(mi.rep.release_secs_total) / mi.rep.verified_trades : null;
              return (
                <motion.div key={ad.id} layout initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }}
                  className={cn("group relative overflow-hidden rounded-3xl border bg-card/70 p-5 backdrop-blur transition-colors hover:border-verified/40 sm:p-6", isDesk && "border-verified/30")}>
                  {isDesk && <div className="absolute -right-20 -top-20 size-56 rounded-full bg-verified/10 blur-3xl" />}
                  <div className="relative grid items-center gap-5 md:grid-cols-[1.4fr_1fr_1fr_1fr_auto]">
                    <div className="flex items-center gap-4">
                      <div className={cn("flex size-12 shrink-0 items-center justify-center rounded-2xl font-display text-lg font-bold", isDesk ? "bg-verified text-primary-foreground" : "bg-secondary")}>
                        {isCloud ? "CD" : isDesk ? "DD" : ad.merchant.slice(1, 3)}
                      </div>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-semibold">{isCloud ? "NFA Cloud Desk" : isDesk ? "NFA Demo Desk" : `Merchant ${shortAddress(ad.merchant)}`}</p>
                          {isDesk && <Badge variant="secondary" className="text-[10px]">Try me</Badge>}
                          {isCloud && <Badge variant="outline" className="text-[10px]" title="This merchant's Teller is its own always-on service, deployed like any merchant's, not part of our server">Cloud Teller</Badge>}
                          <Badge variant="outline" className="text-[10px]">{sym}</Badge>
                          {tier && tier.tier > 0 && (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Badge variant="outline" className="gap-1 border-verified/40 text-[10px] text-verified" data-testid="tier-badge"><Layers className="size-3" /> {TIER_NAMES[tier.tier] ?? `Tier ${tier.tier}`}</Badge>
                              </TooltipTrigger>
                              <TooltipContent>Staking tier {tier.tier}: this merchant keeps bond reserve in the escrow, which allows deals up to {formatAsset(tier.max_deal)} {sym}. More reserve, higher limits and ranking.</TooltipContent>
                            </Tooltip>
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                          <span className="flex items-center gap-1"><BadgeCheck className="size-3.5 text-verified" /> {mi?.rep.verified_trades ?? "–"} proof-verified</span>
                          {avg !== null && <span className="flex items-center gap-1"><Clock className="size-3.5" /> {formatDuration(avg)} avg</span>}
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span className={cn("flex items-center gap-1", mi?.tellerLive ? "text-verified" : "")}>
                                <span className={cn("size-1.5 rounded-full", mi?.tellerLive ? "bg-verified" : "bg-muted-foreground")} />
                                Teller {mi?.tellerLive ? "live" : "offline"}
                              </span>
                            </TooltipTrigger>
                            <TooltipContent>Teller auto-releases when the bank alert arrives. Live = heartbeat on-chain in the last 20 minutes.</TooltipContent>
                          </Tooltip>
                        </div>
                      </div>
                    </div>
                    <Stat label="Rate" value={<><span className="text-naira">{formatNaira(ad.rate_kobo)}</span><span className="text-xs text-muted-foreground"> / {sym}</span></>}
                      sub={rate.data && sym === "USDC" ? `${vsOfficial(ad.rate_kobo, rate.data.centralKobo)} vs official` : undefined} />
                    {side === 0 ? <Stat label="Available" value={`${formatAsset(ad.liquidity)} ${sym}`} /> : <Stat label="Pays with" value="Debit proof" sub="Classic protection" />}
                    <Stat label="Limits" value={`${formatAsset(ad.min_amount).replace(/\.00$/, "")}–${formatAsset(tier && tier.max_deal < ad.max_amount ? tier.max_deal : ad.max_amount).replace(/\.00$/, "")} ${sym}`} sub={`Bank: ${ad.recipient.bank_id}`} />
                    {side === 0
                      ? <Button size="lg" className="gap-2" onClick={() => setBuying(ad)}>Buy <ArrowRight /></Button>
                      : <Button size="lg" variant="outline" className="gap-2 border-naira/40" onClick={() => setSelling(ad)}>Sell <ArrowRight /></Button>}
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>

        <div className="mt-10 grid gap-4 sm:grid-cols-3">
          {[
            { icon: ShieldCheck, t: "USDC is locked first", d: "The merchant's USDC sits in the escrow before you pay. It can't be withdrawn while your deal is open." },
            { icon: Zap, t: "Released by proof", d: "The bank's signed alert is proven on Stellar. No screenshot, no waiting on a person." },
            { icon: Clock, t: "Protected if they stall", d: "Prove your debit alert and you can finalise after the window. Disputes are bonded." },
          ].map((x) => (
            <div key={x.t} className="rounded-2xl border border-border/60 p-5">
              <x.icon className="size-5 text-verified" />
              <p className="mt-3 font-medium">{x.t}</p>
              <p className="mt-1 text-sm text-muted-foreground">{x.d}</p>
            </div>
          ))}
        </div>
      </div>
      <BuyDialog ad={buying} onClose={() => setBuying(null)} isDesk={buying?.merchant === desk.data?.merchant} />
      <SellDialog ad={selling} onClose={() => setSelling(null)} isDesk={selling?.merchant === desk.data?.merchant} />
    </div>
  );
}

/** How far an ad's rate is from the official rate, e.g. "+14.2%". USDC is treated as one US dollar. */
function vsOfficial(rateKobo: bigint, officialKobo: number) {
  const pct = (Number(rateKobo) / officialKobo - 1) * 100;
  return `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%`;
}

function Stat({ label, value, sub }: { label: string; value: React.ReactNode; sub?: string }) {
  return (
    <div>
      <p className="text-[11px] uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className="mt-0.5 font-medium tabular">{value}</p>
      {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
    </div>
  );
}

function BuyDialog({ ad, onClose, isDesk }: { ad: AdView | null; onClose: () => void; isDesk: boolean }) {
  const w = useWallet();
  const router = useRouter();
  const [amount, setAmount] = useState("10");
  const [busy, setBusy] = useState(false);
  const sym = ad ? assetSymbol(TESTNET, ad.asset) : "USDC";

  let parsed: bigint | null = null;
  let err: string | null = null;
  try { parsed = parseAsset(amount); } catch (e) { err = (e as Error).message; }
  if (ad && parsed !== null) {
    if (parsed < ad.min_amount || parsed > ad.max_amount) err = `Between ${formatAsset(ad.min_amount)} and ${formatAsset(ad.max_amount)} ${sym}`;
    else if (parsed > ad.liquidity) err = `Only ${formatAsset(ad.liquidity)} ${sym} available`;
  }
  const naira = ad && parsed ? nairaFor(parsed, ad.rate_kobo) : null;

  const go = async () => {
    if (!ad || !parsed || !w.address) return;
    setBusy(true);
    const t = toast.loading("Confirm with your passkey…");
    try {
      const { dealId, hash } = await takeAd(w.submit as never, ad.id, w.address, parsed);
      toast.success(`Deal opened. ${sym} is locked for you.`, { id: t, action: { label: "View tx", onClick: () => window.open(`https://stellar.expert/explorer/testnet/tx/${hash}`, "_blank") } });
      router.push(`/deal/${dealId}`);
    } catch (e) {
      toast.error((e as Error).message, { id: t });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={!!ad} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display text-2xl">Buy USDC</DialogTitle>
          <DialogDescription>
            {isDesk ? "From the NFA Demo Desk. Pay with TestBank on the next screen: no real money." : `The merchant's ${sym} is locked into your deal as soon as you open it.`}
          </DialogDescription>
        </DialogHeader>
        {ad && (
          <div className="space-y-4">
            <div className="rounded-2xl border bg-background/60 p-4">
              <label className="text-xs text-muted-foreground" htmlFor="amt">You get</label>
              <div className="flex items-center gap-2">
                <input id="amt" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus
                  className="w-full bg-transparent font-display text-4xl font-semibold tabular outline-none" />
                <span className="font-display text-xl text-verified">{sym}</span>
              </div>
              {err && <p className="mt-1 text-xs text-forged">{err}</p>}
            </div>
            <div className="flex items-center justify-between rounded-2xl border border-naira/25 bg-naira/5 p-4">
              <div>
                <p className="text-xs text-muted-foreground">You pay about</p>
                <p className="font-display text-2xl font-semibold tabular text-naira">{naira !== null && !err ? formatNaira(naira) : "–"}</p>
              </div>
              <p className="max-w-[48%] text-right text-[11px] leading-snug text-muted-foreground">
                The contract adds a small unique amount so your payment can be matched exactly. You&apos;ll see the final amount next.
              </p>
            </div>
            {w.status === "connected" ? (
              <Button size="lg" className="w-full gap-2" disabled={!!err || busy} onClick={go}>
                {busy ? <Loader2 className="animate-spin" /> : <ShieldCheck />} Lock USDC and open deal
              </Button>
            ) : (
              <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed p-4 text-center text-sm text-muted-foreground">
                Sign in with a passkey to open a deal. No seed phrase, no XLM.
                <ConnectButton size="default" />
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function SellDialog({ ad, onClose, isDesk }: { ad: AdView | null; onClose: () => void; isDesk: boolean }) {
  const w = useWallet();
  const router = useRouter();
  const [amount, setAmount] = useState("5");
  const [busy, setBusy] = useState(false);
  const profile = w.address && typeof window !== "undefined" ? sellerProfile(w.address) : null;
  const bal = useQuery({ queryKey: ["usdc", w.address], queryFn: () => usdcBalance(w.address!), enabled: !!w.address && !!ad, refetchInterval: 8_000 });
  const [funding, setFunding] = useState(false);
  const faucet = async () => {
    if (!w.address) return;
    setFunding(true);
    try { const r = await api.faucet(w.address); toast.success(`${r.usdc} test USDC sent to your wallet`); await bal.refetch(); }
    catch (e) { toast.error((e as Error).message); }
    finally { setFunding(false); }
  };

  let parsed: bigint | null = null;
  let err: string | null = null;
  try { parsed = parseAsset(amount); } catch (e) { err = (e as Error).message; }
  if (ad && parsed !== null && (parsed < ad.min_amount || parsed > ad.max_amount)) err = `Between ${formatAsset(ad.min_amount)} and ${formatAsset(ad.max_amount)} USDC`;
  else if (parsed !== null && bal.data !== undefined && parsed > bal.data) err = `Your wallet has ${formatAsset(bal.data)} USDC`;
  const naira = ad && parsed ? nairaFor(parsed, ad.rate_kobo) : null;

  const go = async () => {
    if (!ad || !parsed || !w.address) return;
    setBusy(true);
    const t = toast.loading("Confirm with your passkey…");
    try {
      const { recipient } = await sellerRecipient(w.address);
      const { dealId, hash } = await takeAd(w.submit as never, ad.id, w.address, parsed, recipient);
      toast.success("Deal opened. Your USDC is locked until you release it.", { id: t, action: { label: "View tx", onClick: () => window.open(`https://stellar.expert/explorer/testnet/tx/${hash}`, "_blank") } });
      router.push(`/deal/${dealId}`);
    } catch (e) {
      toast.error((e as Error).message, { id: t });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={!!ad} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display text-2xl">Sell USDC</DialogTitle>
          <DialogDescription>
            {isDesk ? "To the NFA Demo Desk. It pays your TestBank demo account: no real money." : "The merchant pays naira to your account and proves the debit on-chain."}
          </DialogDescription>
        </DialogHeader>
        {ad && (
          <div className="space-y-4">
            <div className="rounded-2xl border bg-background/60 p-4">
              <label className="text-xs text-muted-foreground" htmlFor="sell-amt">You lock</label>
              <div className="flex items-center gap-2">
                <input id="sell-amt" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus
                  className="w-full bg-transparent font-display text-4xl font-semibold tabular outline-none" />
                <span className="font-display text-xl text-verified">USDC</span>
              </div>
              {err && <p className="mt-1 text-xs text-forged">{err}</p>}
              {w.status === "connected" && (
                <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground">
                  <span>In your wallet: <span className="tabular">{bal.data !== undefined ? `${formatAsset(bal.data)} USDC` : "…"}</span></span>
                  <button type="button" className="font-medium text-verified hover:underline disabled:opacity-50" disabled={funding} onClick={faucet}>{funding ? "…" : "Get test USDC"}</button>
                </div>
              )}
            </div>
            <div className="flex items-center justify-between rounded-2xl border border-naira/25 bg-naira/5 p-4">
              <div>
                <p className="text-xs text-muted-foreground">You receive about</p>
                <p className="font-display text-2xl font-semibold tabular text-naira">{naira !== null && !err ? formatNaira(naira) : "–"}</p>
              </div>
              <p className="max-w-[48%] text-right text-[11px] leading-snug text-muted-foreground">Plus a unique ₦1–₦{naira !== null && !err ? (maxUniqueOffset(naira) / 100n).toString() : "999"} the contract adds so the payment matches your deal exactly.</p>
            </div>
            {profile && (
              <div className="rounded-2xl border p-4 text-xs text-muted-foreground">
                <p className="font-medium text-foreground">Paid to your TestBank demo account ****{profile.last4}</p>
                <p className="mt-1">Alerts go to <span className="font-mono">{profile.inbox}</span>. Only a salted hash of it goes on-chain; the salt stays in this browser.</p>
              </div>
            )}
            {w.status === "connected" ? (
              <Button size="lg" className="w-full gap-2" disabled={!!err || busy} onClick={go}>
                {busy ? <Loader2 className="animate-spin" /> : <ShieldCheck />} Lock USDC and open deal
              </Button>
            ) : (
              <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed p-4 text-center text-sm text-muted-foreground">
                Sign in with a passkey to open a deal. No seed phrase, no XLM.
                <ConnectButton size="default" />
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
