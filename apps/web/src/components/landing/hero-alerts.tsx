"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { BadgeCheck, CheckCheck, ImageIcon, Mail, ShieldX } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The pitch in one loop: two alerts that look identical. The scanner passes; the
 * screenshot has no bank signature and is stamped FORGED, the DKIM-signed email
 * becomes a proof and the platform's order is marked paid. The transaction shown is
 * the real testnet order verification on nfa_attest from the README (e2e:attest).
 */
const PHASES = [1600, 2200, 3800, 900] as const; // show, scan, verdict, reset
const ORDER_TX = "198eb5692ee81f97114be77b7190d976fb924cf0af1e8131c96badb19c6f0142";

export function HeroAlerts() {
  const [phase, setPhase] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => setPhase((p) => (p + 1) % PHASES.length), PHASES[phase]);
    return () => clearTimeout(t);
  }, [phase]);

  const scanning = phase === 1;
  const verdict = phase === 2;

  return (
    <div className="relative mx-auto w-full max-w-[520px]">
      <div className="absolute -inset-10 -z-10 rounded-full bg-verified/10 blur-3xl" />
      <div className="grid grid-cols-2 gap-3 sm:gap-4">
        <AlertCard
          kind="fake"
          scanning={scanning}
          verdict={verdict}
          source={<><ImageIcon className="size-3.5" /> Screenshot from buyer</>}
        />
        <AlertCard
          kind="real"
          scanning={scanning}
          verdict={verdict}
          source={<><Mail className="size-3.5" /> Bank email · DKIM</>}
        />
      </div>

      <div className="relative mt-4 h-[92px]">
        <AnimatePresence mode="wait">
          {verdict ? (
            <motion.a
              key="release"
              href={`https://stellar.expert/explorer/testnet/tx/${ORDER_TX}`}
              target="_blank"
              rel="noreferrer"
              initial={{ opacity: 0, y: 14, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ type: "spring", bounce: 0.3, duration: 0.6, delay: 0.35 }}
              className="ring-glow absolute inset-0 flex items-center gap-4 rounded-2xl border border-verified/30 bg-card/80 px-4 backdrop-blur"
            >
              <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-verified text-primary-foreground">
                <CheckCheck className="size-5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="font-display text-xl font-semibold tabular">
                  Order <span className="text-verified">paid</span>
                </p>
                <p className="truncate font-mono text-[11px] text-muted-foreground">
                  proof verified on Stellar · tx {ORDER_TX.slice(0, 10)}…{ORDER_TX.slice(-6)}
                </p>
              </div>
              <div className="text-right">
                <p className="font-display text-2xl font-semibold tabular text-verified">11s</p>
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">alert → paid</p>
              </div>
            </motion.a>
          ) : (
            <motion.div
              key="wait"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 flex items-center justify-center rounded-2xl border border-dashed border-border text-sm text-muted-foreground"
            >
              {scanning ? (
                <span className="flex items-center gap-2"><span className="size-2 animate-pulse rounded-full bg-verified" /> Checking the bank&apos;s signature…</span>
              ) : (
                "They look the same. Only one can mark an order paid."
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

function AlertCard({ kind, scanning, verdict, source }: { kind: "fake" | "real"; scanning: boolean; verdict: boolean; source: React.ReactNode }) {
  const fake = kind === "fake";
  return (
    <motion.div
      animate={verdict ? (fake ? { rotate: -1.5, y: 6, opacity: 0.85 } : { rotate: 0.6, y: -4 }) : { rotate: 0, y: 0, opacity: 1 }}
      transition={{ type: "spring", bounce: 0.35, duration: 0.7 }}
      className={cn(
        "relative overflow-hidden rounded-2xl border bg-card p-3.5 shadow-2xl shadow-black/20 transition-shadow duration-500 sm:p-4",
        verdict && (fake ? "ring-forged border-forged/40" : "ring-glow border-verified/40"),
      )}
    >
      <div className="mb-3 flex items-center gap-1.5 text-[10.5px] font-medium text-muted-foreground">{source}</div>
      <div className="mb-2 flex items-center gap-2">
        <div className="flex size-7 items-center justify-center rounded-lg bg-naira/15 font-display text-xs font-bold text-naira">TB</div>
        <div className="leading-tight">
          <p className="text-[11px] font-semibold">TestBank Alert</p>
          <p className="text-[9.5px] text-muted-foreground">alerts@testbank.nfa</p>
        </div>
      </div>
      <p className="text-[10px] font-semibold uppercase tracking-wider text-verified/90">Credit</p>
      <p className="font-display text-[1.35rem] font-semibold leading-tight tabular sm:text-2xl">₦50,190.00</p>
      <dl className="mt-2 space-y-1 text-[10.5px] text-muted-foreground">
        <div className="flex justify-between"><dt>Acct</dt><dd className="font-mono">****3456</dd></div>
        <div className="flex justify-between"><dt>Narr</dt><dd className="font-mono">NFA-KKMMZG</dd></div>
        <div className="flex justify-between"><dt>Bal</dt><dd className="blur-[3px] select-none">₦1,204,880.12</dd></div>
      </dl>

      {/* Scanner beam */}
      <AnimatePresence>
        {scanning && (
          <motion.div
            key="beam"
            initial={{ top: "-20%" }}
            animate={{ top: "110%" }}
            exit={{ opacity: 0 }}
            transition={{ duration: 1.8, ease: [0.65, 0, 0.35, 1] }}
            className="pointer-events-none absolute inset-x-0 h-16"
            style={{ background: "linear-gradient(to bottom, transparent, color-mix(in oklch, var(--verified) 30%, transparent), transparent)" }}
          >
            <div className="absolute inset-x-0 top-1/2 h-px bg-verified shadow-[0_0_12px_2px_var(--verified)]" />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Verdict stamp */}
      <AnimatePresence>
        {verdict && (
          <motion.div
            key="stamp"
            initial={{ scale: 2.4, opacity: 0, rotate: fake ? -24 : 12 }}
            animate={{ scale: 1, opacity: 1, rotate: fake ? -14 : 8 }}
            exit={{ opacity: 0, scale: 0.9 }}
            transition={{ type: "spring", stiffness: 420, damping: 18 }}
            className={cn(
              "absolute inset-0 flex flex-col items-center justify-center gap-2 bg-card/80 backdrop-blur-[2px]",
            )}
          >
            <div className={cn("flex items-center gap-1.5 rounded-lg border-2 px-3 py-1 font-display text-lg font-bold tracking-widest", fake ? "border-forged text-forged" : "border-verified text-verified")}>
              {fake ? <ShieldX className="size-5" /> : <BadgeCheck className="size-5" />}
              {fake ? "FORGED" : "VERIFIED"}
            </div>
            <p className={cn("max-w-[80%] text-center text-[10.5px] font-medium leading-snug", fake ? "text-forged" : "text-verified")}>
              {fake ? "No bank signature. Can't even be submitted." : "DKIM signature valid. Proof verified on Stellar."}
            </p>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
