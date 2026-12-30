"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { neverLoaded } from "@/components/app/load-error";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertTriangle, ArrowUpRight, BadgeCheck, Banknote, Cpu, FileCheck2, Inbox, Landmark, Loader2, Lock, MailWarning, Search, ShieldCheck, ShieldX, Sparkles, Timer, UserCheck, UserX,
} from "lucide-react";
import { toast } from "sonner";
import { DEAL_STATE_LABEL, TESTNET, assetSymbol, decodeReference, formatAsset, formatDuration, formatNaira, shortAddress, stateName, txUrl } from "@nofakealert/sdk";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { CopyButton } from "@/components/app/copy";
import { useDeal, useReleaseTx } from "@/lib/chain";
import { ProtectionPanel } from "@/components/app/protection-panel";
import { SellDeal } from "@/components/app/sell-deal";
import { NotifyButton } from "@/components/app/notify-button";
import { TelegramButton } from "@/components/app/telegram-connect";
import { startIdCheck } from "@/lib/id-check";
import { api, useDealJobs, useDesk, type JobStep, type TellerJob } from "@/lib/api";
import { useWallet } from "@/lib/wallet";
import { NET } from "@/lib/config";
import { cn } from "@/lib/utils";
import { useTestbankAccount } from "@/hooks/use-testbank-account";
import { TestbankAccount } from "@/components/app/testbank-account";

function useNow(active = true) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

export function DealView({ id }: { id: string }) {
  const dealId = /^\d+$/.test(id) ? BigInt(id) : null;
  const deal = useDeal(dealId);
  const desk = useDesk();
  const w = useWallet();
  const d = deal.data;
  const state = d ? stateName(d.state) : null;
  const isCloud = !!d && desk.data?.cloud?.adId === d.ad_id;
  const isDesk = !!d && (desk.data?.merchant === d.merchant || isCloud);
  const settled = !!d && d.state >= 3;
  // Keep polling until the deal is settled and Teller has recorded its last step (the tx hash).
  const jobs = useDealJobs(id, (data) => !d || !settled || (data?.jobs ?? []).some((j) => j.outcome === "running"));
  const [paying, setPaying] = useState<null | "real" | "fake" | "other">(null);
  const tb = useTestbankAccount(w.address);

  const allJobs = jobs.data?.jobs ?? [];
  const realJob = [...allJobs].reverse().find((j) => !j.tampered && j.outcome !== "rejected") ?? null;
  // One payment at a time: while Teller works on an alert, a second transfer would only pay twice.
  const working = realJob?.outcome === "running";
  const nameHeld = !settled && isNameHold(realJob);
  const fakes = allJobs.filter((j) => j.tampered || j.outcome === "rejected");
  const reference = d ? decodeReference(d.reference) : null;
  const releaseTx = useReleaseTx(d, realJob?.tx);

  const pay = async (tamper: boolean, fromAccount: "own" | "other" = "own") => {
    setPaying(tamper ? "fake" : fromAccount === "other" ? "other" : "real");
    try {
      if (!tamper && !tb.token) throw new Error("Get test naira first: a real transfer comes out of your TestBank account.");
      const r = await api.pay(id, tamper, fromAccount, tamper ? undefined : tb.token ?? undefined);
      if (!tamper) tb.spent(r.balanceKobo);
      toast[tamper || fromAccount === "other" ? "warning" : "success"](
        tamper ? "Forged alert sent to the merchant's Teller…" : fromAccount === "other" ? "Someone else's account paid. Watch Teller's name check →" : "TestBank transfer sent. Watch the alert arrive →",
      );
      // Don't hold the button on the refresh: polling shows the alert's progress either way.
      void jobs.refetch();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setPaying(null);
    }
  };

  if (dealId === null) return <Centered>That isn&apos;t a deal number.</Centered>;
  // Only when nothing was ever loaded: one failed refresh mustn't blank a live deal.
  if (neverLoaded(deal)) return <Centered>Couldn&apos;t load deal #{id}. It may not exist yet, or Stellar testnet isn&apos;t answering. <button type="button" className="underline underline-offset-4" onClick={() => void deal.refetch()}>Try again</button></Centered>;

  return (
    <div className="relative">
      <div className="bg-aurora absolute inset-x-0 top-0 -z-10 h-96" />
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-12">
        <div className="mb-8 flex flex-wrap items-center gap-3">
          <Link href="/market" className="text-sm text-muted-foreground hover:text-foreground">Market</Link>
          <span className="text-muted-foreground">/</span>
          <h1 className="font-display text-3xl font-semibold sm:text-4xl">Deal #{id}</h1>
          {state && <StateBadge state={state} />}
          {d && d.side === 0 && w.address === d.payer && <Badge variant="outline">You&apos;re the buyer</Badge>}
          {d && d.side === 1 && w.address === d.locker && <Badge variant="outline">You&apos;re the seller</Badge>}
          {d && d.state < 3 && (
            <span className="ml-auto flex flex-wrap gap-2">
              {w.address && (w.address === d.payer || w.address === d.locker) && <TelegramButton address={w.address} />}
              <NotifyButton dealId={id} />
            </span>
          )}
        </div>

        {!d ? (
          <div className="grid gap-6 lg:grid-cols-[1fr_1.1fr]"><Skeleton className="h-[480px] rounded-3xl" /><Skeleton className="h-[480px] rounded-3xl" /></div>
        ) : d.side === 1 ? (
          <div className="grid gap-6 lg:grid-cols-[1fr_1fr]">
            <SellDeal deal={d} isDesk={isDesk} />
            <div className="space-y-6">
              {d.state >= 2 && <ProtectionPanel deal={d} />}
              <DealFacts d={d} />
            </div>
          </div>
        ) : (
          <div className="grid gap-6 lg:grid-cols-[1fr_1.1fr]">
            {/* Left: what to pay, or the outcome */}
            <div className="space-y-6">
              <AnimatePresence mode="wait">
                {d.state === 3 ? (
                  <Released key="rel" amount={formatAsset(d.amount)} sym={assetSymbol(TESTNET, d.asset)} id={id} tx={releaseTx} secs={Number(d.settled_at - d.created_at)} />
                ) : (
                  <motion.div key="pay" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.98 }}
                    className="relative overflow-hidden rounded-3xl border border-naira/25 bg-card/80 p-6 sm:p-8">
                    <div className="absolute -right-24 -top-24 size-72 rounded-full bg-naira/10 blur-3xl" />
                    <div className="relative">
                      <div className="flex items-center justify-between">
                        <p className="text-sm text-muted-foreground">Send exactly</p>
                        {d.state === 0 && <Countdown until={Number(d.pay_by)} graceUntil={Number(d.terms.refund_after)} />}
                      </div>
                      <div className="mt-1 flex items-center gap-3">
                        <p className="font-display text-5xl font-semibold tabular text-naira sm:text-6xl">{formatNaira(d.naira_kobo)}</p>
                        <CopyButton value={(Number(d.naira_kobo) / 100).toFixed(2)} label="Amount" />
                      </div>
                      <p className="mt-2 text-sm text-muted-foreground">
                        for <span className="font-medium text-foreground">{formatAsset(d.amount)} {assetSymbol(TESTNET, d.asset)}</span>, already locked in the escrow for you. The odd naira is on purpose: it&apos;s how your payment is matched.
                      </p>

                      <div className="mt-6 grid gap-3 rounded-2xl border bg-background/50 p-4 text-sm">
                        <Row icon={Landmark} k="Bank" v={isDesk ? "TestBank (fictional)" : d.recipient.bank_id} />
                        <Row icon={Banknote} k="Account" v={isDesk && desk.data ? <span className="font-mono">{desk.data.accountNumber}</span> : <span className="font-mono">****{String(d.recipient.last4).padStart(4, "0")}</span>}
                          extra={isDesk && desk.data ? <CopyButton value={desk.data.accountNumber} label="Account number" /> : null} />
                        {isDesk && <Row icon={BadgeCheck} k="Name" v="NFA DEMO DESK" />}
                        <Row icon={FileCheck2} k="Narration" v={<span className="font-mono font-semibold text-verified">{reference ?? "–"}</span>} extra={reference ? <CopyButton value={reference} label="Reference" /> : null} />
                      </div>
                      <p className="mt-3 flex items-start gap-2 text-xs text-muted-foreground">
                        <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-naira" />
                        Paste the reference into your transfer&apos;s narration. If your bank cuts it off, the exact amount still matches your deal.
                      </p>
                      <p className="mt-2 flex items-start gap-2 text-xs text-muted-foreground">
                        <Timer className="mt-0.5 size-3.5 shrink-0 text-naira" />
                        Pay before the timer ends. If your bank&apos;s alert is late, it can still release this deal until {new Date(Number(d.terms.refund_after) * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}. After that the seller can be refunded.
                      </p>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              {isDesk && d.state <= 2 && (
                <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }} className="rounded-3xl border bg-card/70 p-6">
                  <div className="flex items-center gap-3">
                    <div className="flex size-10 items-center justify-center rounded-xl bg-naira/15 font-display font-bold text-naira">TB</div>
                    <div>
                      <p className="font-semibold">{d.state === 0 ? "Pay with TestBank" : "The credit lands late"}</p>
                      <p className="text-xs text-muted-foreground">A fictional bank with a real DKIM key in the on-chain registry. You pay from a TestBank account with test naira; no real money moves.</p>
                      {isCloud && <p className="mt-1 text-xs text-verified">This merchant&apos;s Teller runs as its own cloud service, deployed the way any merchant deploys theirs. TestBank delivers the alert to it; our server holds none of its keys.</p>}
                    </div>
                  </div>
                  {nameHeld && (
                    <div role="status" data-testid="name-held" className="mt-5 flex gap-3 rounded-2xl border border-naira/40 bg-naira/10 p-4 text-sm">
                      <UserX className="mt-0.5 size-5 shrink-0 text-naira" />
                      <div>
                        <p className="font-semibold">Payment held: it came from someone else&apos;s account</p>
                        <p className="mt-1 text-muted-foreground">The name on the bank alert isn&apos;t the name you verified, so Teller didn&apos;t release anything. The USDC is still locked for this deal, and the merchant can review the payment. To finish the deal, pay from your own account with the Send button.</p>
                      </div>
                    </div>
                  )}
                  <TestbankAccount tb={tb} needKobo={d.naira_kobo} className="mt-5" />
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <Button size="lg" className="gap-2" disabled={!!paying || working || !tb.account || BigInt(tb.account.balanceKobo) < d.naira_kobo} onClick={() => pay(false)}>
                      {paying === "real" || working ? <Loader2 className="animate-spin" /> : <Sparkles />} Send {formatNaira(d.naira_kobo)}
                    </Button>
                    <Button size="lg" variant="outline" className="gap-2 border-forged/40 text-forged hover:bg-forged/10 hover:text-forged" disabled={!!paying} onClick={() => pay(true)}>
                      {paying === "fake" ? <Loader2 className="animate-spin" /> : <MailWarning />} Try a fake alert
                    </Button>
                  </div>
                  <p className="mt-3 text-xs text-muted-foreground">&ldquo;Try a fake alert&rdquo; sends the merchant a real TestBank alert with one digit edited, exactly what a fraudster does. It costs nothing, because no money moves.</p>
                  {d.state === 0 && w.address === d.payer && <NameCheck payer={d.payer} busy={!!paying || working} onOtherAccount={() => pay(false, "other")} />}
                </motion.div>
              )}

              {!isDesk && d.state === 0 && (
                <div className="rounded-3xl border bg-card/60 p-6 text-sm text-muted-foreground">
                  <p className="font-medium text-foreground">After you pay</p>
                  <p className="mt-1">The merchant&apos;s Teller sees the bank alert, proves it and releases your USDC. If they stall, prove your debit alert below.</p>
                </div>
              )}

              <ProtectionPanel deal={d} />

              <DealFacts d={d} />
            </div>

            {/* Right: live timeline */}
            <Timeline deal={d} job={realJob} fakes={fakes} />
          </div>
        )}
      </div>
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto flex min-h-[50vh] max-w-xl items-center justify-center px-4 text-center text-muted-foreground">{children}</div>;
}

function StateBadge({ state }: { state: ReturnType<typeof stateName> }) {
  const tone = state === "Released" || state === "Resolved" ? "bg-verified/15 text-verified border-verified/30" : state === "Disputed" ? "bg-forged/10 text-forged border-forged/30" : state === "Refunded" ? "bg-muted text-muted-foreground" : "bg-naira/10 text-naira border-naira/30";
  return <span className={cn("rounded-full border px-3 py-1 text-xs font-medium", tone)}>{DEAL_STATE_LABEL[state]}</span>;
}

function Row({ icon: Icon, k, v, extra }: { icon: typeof Landmark; k: string; v: React.ReactNode; extra?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <Icon className="size-4 text-muted-foreground" />
      <span className="w-20 text-muted-foreground">{k}</span>
      <span className="flex-1 truncate">{v}</span>
      {extra}
    </div>
  );
}

/** Time left to pay; then the grace in which a late bank alert still settles the deal (T54). */
function Countdown({ until, graceUntil }: { until: number; graceUntil: number }) {
  const now = useNow();
  const left = until - now / 1000;
  return (
    <span className={cn("flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-xs tabular", left < 300 ? "border-forged/40 text-forged" : "text-muted-foreground")}>
      <Timer className="size-3.5" /> {left > 0 ? formatDuration(left) : graceUntil - now / 1000 > 0 ? `late alerts: ${formatDuration(graceUntil - now / 1000)}` : "expired"}
    </span>
  );
}

function DealFacts({ d }: { d: NonNullable<ReturnType<typeof useDeal>["data"]> }) {
  const facts: Array<[string, React.ReactNode]> = [
    ["Escrow", <a key="e" className="font-mono hover:text-foreground" href={`${NET.explorer}/contract/${NET.contracts.escrow}`} target="_blank" rel="noreferrer">{shortAddress(NET.contracts.escrow, 6)}</a>],
    ["Merchant", <span key="m" className="font-mono">{shortAddress(d.merchant, 6)}</span>],
    [d.side === 1 ? "Seller" : "Buyer", <span key="b" className="font-mono">{shortAddress(d.side === 1 ? d.locker : d.payer, 6)}</span>],
    ["Protection", d.protection_mode === 0 ? "Teller (auto-flag, liveness-gated default)" : "Classic"],
    ["Opened", new Date(Number(d.created_at) * 1000).toLocaleString()],
  ];
  return (
    <div className="rounded-3xl border border-border/60 p-5 text-sm">
      <p className="mb-3 font-medium">On-chain facts</p>
      <dl className="grid gap-2">
        {facts.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3"><dt className="text-muted-foreground">{k}</dt><dd className="text-right text-muted-foreground">{v}</dd></div>
        ))}
      </dl>
    </div>
  );
}

/* ---------------- Timeline ---------------- */

/** Teller held the payment because the sender's name isn't the buyer's verified name (T19). */
const isNameHold = (job: TellerJob | null) => job?.outcome === "held" && job.steps.some((s) => s.step === "name" && s.result === "mismatch");

type Phase = "done" | "active" | "idle" | "bad";

function Timeline({ deal, job, fakes }: { deal: NonNullable<ReturnType<typeof useDeal>["data"]>; job: TellerJob | null; fakes: TellerJob[] }) {
  const steps = job?.steps ?? [];
  const get = <K extends JobStep["step"]>(k: K) => steps.find((s) => s.step === k) as Extract<JobStep, { step: K }> | undefined;
  const received = get("received");
  const dkim = get("dkim");
  const matched = get("matched");
  const proving = get("proving");
  const proved = get("proved");
  const submitted = get("submitted");
  const stop = steps.find((s) => s.step === "held" || s.step === "failed") as { reason: string } | undefined;
  const released = deal.state === 3;
  const running = !!received && !submitted && !stop;
  const now = useNow(running);
  const elapsed = received ? ((submitted?.at ?? (running ? now : received.at)) - received.at) / 1000 : null;

  // Teller's step record is kept for a while only; the chain is what lasts. A release with a spent
  // alert and no payment claim can only have come from a proven credit alert.
  const over = deal.state >= 3 && !received;
  const proven = over && released && deal.nullifiers.length > 0 && deal.paid_claimed_at === 0n;
  const past = (waiting: string) => (proven ? "Confirmed by the proof on Stellar." : over ? "No record is kept for this step." : waiting);
  const phase = (done: boolean, active: boolean): Phase => (done ? "done" : active ? "active" : "idle");
  const items: Array<{ icon: typeof Lock; title: string; body: React.ReactNode; p: Phase }> = [
    { icon: Lock, title: `${assetSymbol(TESTNET, deal.asset)} locked in escrow`, body: `${formatAsset(deal.amount)} ${assetSymbol(TESTNET, deal.asset)} reserved for this deal on Stellar.`, p: "done" },
    { icon: Inbox, title: "Bank alert arrives", body: received ? "The merchant's Teller received the bank's email." : past("Waiting for your transfer's alert at the merchant's inbox…"), p: phase(!!received || proven, !received && deal.state === 0) },
    { icon: ShieldCheck, title: "Bank signature checked", body: dkim ? (dkim.ok ? "DKIM signature valid: the bank really sent this." : dkim.reason) : past("The DKIM signature must match every signed header."), p: dkim ? (dkim.ok ? "done" : "bad") : phase(proven, !!received) },
    { icon: Search, title: "Matched to this deal", body: matched ? `Exactly ${formatNaira(deal.naira_kobo)} to the right account, after the deal opened.` : stop ? stop.reason : past("Unique amount, recipient and time must all match."), p: matched ? "done" : stop ? "bad" : phase(proven, !!dkim?.ok) },
    { icon: Cpu, title: isNameHold(job) ? "Held: the sender's name doesn't match" : "Proof of the alert", body: isNameHold(job) ? "The payment came from an account in another name, a common stolen-account scam. No proof was made and nothing was released." : proved ? `Proved in ${((proved.witnessMs + proved.proveMs) / 1000).toFixed(1)}s. Only the proof and its outputs (amount, reference, recipient hash, time) leave the inbox.` : matched && stop ? `Teller couldn't finish: ${stop.reason}` : proving ? "Proving the alert on the merchant's machine; the email isn't sent anywhere…" : past("Generated locally by Teller."), p: proved ? "done" : matched && stop ? "bad" : phase(proven, !!proving) },
    { icon: BadgeCheck, title: `Verified on Stellar, ${assetSymbol(TESTNET, deal.asset)} released`, body: released ? <>Released to the buyer.{submitted && <> <a className="inline-flex items-center gap-0.5 text-verified underline-offset-4 hover:underline" href={txUrl(NET, submitted.tx)} target="_blank" rel="noreferrer">View tx <ArrowUpRight className="size-3" /></a></>}</> : "The escrow checks the proof, the bank key in the registry and the nullifier.", p: phase(released, !!proved || (!!submitted && !released)) },
  ];

  return (
    <div className="space-y-4">
      <div className="relative overflow-hidden rounded-3xl border bg-card/80 p-6 sm:p-8">
        <div className="mb-6 flex items-center justify-between">
          <p className="font-semibold">Live settlement</p>
          <div className={cn("flex items-center gap-2 rounded-full border px-3 py-1 font-mono text-sm tabular", released ? "border-verified/40 text-verified" : "text-muted-foreground")}>
            <Timer className="size-4" />
            {elapsed !== null ? `${elapsed.toFixed(1)}s` : "–"}
            <span className="hidden text-[10px] uppercase tracking-wider sm:inline">alert → release</span>
          </div>
        </div>
        <ol className="relative space-y-1">
          {items.map((it, i) => (
            <motion.li key={it.title} layout className="relative flex gap-4 pb-5 last:pb-0">
              {i < items.length - 1 && (
                <span className="absolute left-[19px] top-10 h-[calc(100%-2.5rem)] w-px bg-border">
                  <motion.span className="absolute inset-x-0 top-0 bg-verified" initial={{ height: 0 }} animate={{ height: it.p === "done" ? "100%" : 0 }} transition={{ duration: 0.5 }} />
                </span>
              )}
              <StepDot p={it.p} icon={it.icon} />
              <div className="min-w-0 pt-1.5">
                <p className={cn("font-medium", it.p === "idle" && "text-muted-foreground", it.p === "bad" && "text-forged")}>{it.title}</p>
                <p className="mt-0.5 text-sm text-muted-foreground">{it.body}</p>
              </div>
            </motion.li>
          ))}
        </ol>
      </div>

      <AnimatePresence>
        {fakes.map((f) => {
          const dk = f.steps.find((s) => s.step === "dkim") as { ok: boolean; reason?: string } | undefined;
          return (
            <motion.div key={f.id} initial={{ opacity: 0, x: 30, rotate: 1 }} animate={{ opacity: 1, x: 0, rotate: 0 }} exit={{ opacity: 0 }}
              className="ring-forged flex items-start gap-4 rounded-3xl border border-forged/40 bg-forged/5 p-5">
              <motion.div initial={{ scale: 2, rotate: -20 }} animate={{ scale: 1, rotate: -8 }} transition={{ type: "spring", stiffness: 400, damping: 15 }}
                className="flex shrink-0 items-center gap-1.5 rounded-lg border-2 border-forged px-2.5 py-1 font-display text-sm font-bold tracking-widest text-forged">
                <ShieldX className="size-4" /> FORGED
              </motion.div>
              <div className="text-sm">
                <p className="font-medium">Fake alert blocked{f.outcome === "running" ? "…" : ""}</p>
                <p className="mt-0.5 text-muted-foreground">{(dk?.reason ?? "The alert failed the bank signature check").replace(/\.?$/, ".")} It never reached the chain, and no money moved.</p>
              </div>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}

function StepDot({ p, icon: Icon }: { p: Phase; icon: typeof Lock }) {
  return (
    <div className="relative z-10 shrink-0">
      {p === "active" && <span className="absolute inset-0 animate-pulse-ring rounded-full bg-verified/40" />}
      <div className={cn("relative flex size-10 items-center justify-center rounded-full border transition-colors duration-500",
        p === "done" && "border-verified bg-verified text-primary-foreground",
        p === "active" && "border-verified/60 bg-verified/10 text-verified",
        p === "idle" && "border-border bg-background text-muted-foreground",
        p === "bad" && "border-forged bg-forged/15 text-forged")}>
        {p === "active" ? <Loader2 className="size-4 animate-spin" /> : <Icon className="size-4" />}
      </div>
    </div>
  );
}

/** Deterministic pseudo-random in [0, 1) for the confetti: render stays pure, every celebration looks the same. */
const rnd = (i: number, k: number) => { const x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return x - Math.floor(x); };

function Released({ amount, sym, id, tx, secs }: { amount: string; sym: string; id: string; tx: string | null; secs: number }) {
  const bits = useMemo(() => Array.from({ length: 22 }, (_, i) => ({ x: (rnd(i, 1) - 0.5) * 520, y: -rnd(i, 2) * 260 - 40, r: rnd(i, 3) * 360, d: 0.4 + rnd(i, 4) * 0.5, i })), []);
  return (
    <motion.div key="released" initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} transition={{ type: "spring", bounce: 0.35 }}
      className="ring-glow relative overflow-hidden rounded-3xl border border-verified/40 bg-card p-8 text-center">
      <div className="bg-grid absolute inset-0 opacity-50" />
      {bits.map((b) => (
        <motion.span key={b.i} className={cn("absolute left-1/2 top-1/2 size-2 rounded-sm", b.i % 3 === 0 ? "bg-naira" : b.i % 3 === 1 ? "bg-verified" : "bg-stellar")}
          initial={{ x: 0, y: 0, opacity: 1, rotate: 0 }} animate={{ x: b.x, y: b.y, opacity: 0, rotate: b.r }} transition={{ duration: 1.4, delay: b.d * 0.3, ease: "easeOut" }} />
      ))}
      <div className="relative">
        <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 300, damping: 14, delay: 0.1 }}
          className="mx-auto flex size-16 items-center justify-center rounded-2xl bg-verified text-primary-foreground">
          <BadgeCheck className="size-8" />
        </motion.div>
        <p className="mt-5 font-display text-5xl font-semibold tabular">{amount} <span className="text-verified">{sym}</span></p>
        <p className="mt-2 text-muted-foreground">released by proof, {formatDuration(secs)} after the deal opened. No screenshot was trusted.</p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Button asChild className="gap-2"><Link href={`/proof/${id}`}><FileCheck2 /> Proof receipt</Link></Button>
          {tx && <Button asChild variant="outline" className="gap-2"><a href={txUrl(NET, tx)} target="_blank" rel="noreferrer">stellar.expert <ArrowUpRight /></a></Button>}
        </div>
      </div>
    </motion.div>
  );
}

/**
 * T19 demo: a buyer with a verified name is protected against a scammer paying from a stolen
 * account. The hosted site checks a real ID with Didit; a local run without Didit keys offers a
 * typed name, labelled MOCK.
 */
function NameCheck({ payer, busy, onOtherAccount }: { payer: string; busy: boolean; onOtherAccount: () => void }) {
  const status = useQuery({ queryKey: ["kyc", payer], queryFn: () => api.kyc(payer), retry: 1 });
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const verify = async () => {
    setSaving(true);
    try {
      await api.kycMock(payer, name);
      toast.success("Name verified (MOCK KYC). Teller will now check who pays.");
      await status.refetch();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const withId = async () => {
    setSaving(true);
    try {
      await startIdCheck(payer);
    } catch (e) {
      toast.error((e as Error).message);
      setSaving(false);
    }
  };
  const offers = status.data?.offers ?? { mock: false, didit: false, diditSandbox: false };
  const viaDidit = status.data?.provider === "didit" && status.data.verified;
  return (
    <div className="mt-5 rounded-2xl border border-dashed p-4 text-sm">
      <p className="flex items-center gap-2 font-medium"><UserCheck className="size-4 text-verified" /> Stolen-account check {viaDidit && status.data?.sandbox ? <Badge variant="outline" className="text-[10px]">Didit sandbox: test data, no real ID checked</Badge> : viaDidit ? <Badge variant="outline" className="text-[10px] border-verified/40 text-verified">Verified with ID (Didit)</Badge> : status.data?.verified || (offers.mock && !offers.didit) ? <Badge variant="outline" className="text-[10px]">MOCK KYC: test only</Badge> : null}</p>
      {status.data?.verified ? (
        <>
          <p className="mt-1 text-xs text-muted-foreground">Your name is verified for this wallet, so you won&apos;t be asked again. TestBank pays from your own account; Teller checks the sender&apos;s name on the alert against it.</p>
          <Button variant="ghost" size="sm" className="mt-2 gap-2 text-forged hover:text-forged" disabled={busy} onClick={onOtherAccount}>
            <UserX className="size-4" /> Pay from someone else&apos;s account instead
          </Button>
        </>
      ) : (
        <>
          <p className="mt-1 text-xs text-muted-foreground">Optional, and only once per wallet: it covers every later deal. With a verified name, a payment from a different account holder (a common stolen-account scam) is held for the merchant instead of released.</p>
          {offers.didit && (
            <Button className="mt-2 gap-2" disabled={saving} onClick={withId}>
              {saving ? <Loader2 className="animate-spin" /> : <UserCheck className="size-4" />} {offers.diditSandbox ? "Try the Didit ID check (sandbox: test data)" : "Verify with your ID (Didit: document + selfie)"}
            </Button>
          )}
          {offers.mock && offers.didit && <p className="mt-4 text-xs text-muted-foreground">No ID with you? Try the flow with a typed name. <Badge variant="outline" className="text-[10px]">MOCK KYC: test only</Badge></p>}
          {offers.mock && (
            <div className="mt-2 flex gap-2">
              <Input aria-label="Your full name" placeholder={offers.didit ? "A typed name (MOCK: no ID checked)" : "Full name as your bank shows it"} value={name} onChange={(e) => setName(e.target.value)} />
              <Button variant="outline" disabled={saving || name.trim().length < 3} onClick={verify}>{saving ? <Loader2 className="animate-spin" /> : null} Verify</Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
