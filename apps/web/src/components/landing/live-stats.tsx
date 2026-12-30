"use client";

import Link from "next/link";
import { motion } from "motion/react";
import { useQuery } from "@tanstack/react-query";
import { Skeleton } from "@/components/ui/skeleton";
import { useTotals } from "@/lib/chain";
import { api } from "@/lib/api";
import { AnimatedNumber } from "@/components/app/animated-number";

/**
 * Live counters, each labelled with where it comes from: nfa_attest's payment_verified events
 * (indexed by the API), the API's own counters (receipts, forged alerts the prover refused), and
 * the escrow. All of it is our own test activity so far; the footer says so and links to /stats.
 */
export function LiveStats() {
  const { data, isLoading, failed } = useTotals();
  const origin = useQuery({ queryKey: ["origin"], queryFn: api.origin, refetchInterval: 60_000, retry: 1 });
  const off = useQuery({ queryKey: ["offchain"], queryFn: api.offchain, refetchInterval: 60_000, retry: 1 });
  const items = [
    { label: "Platform orders proven paid (on-chain)", value: origin.data ? <AnimatedNumber value={origin.data.platformProofs} /> : null, loading: origin.isLoading && !origin.errorUpdateCount },
    { label: "Alert receipts published (API count)", value: off.data ? <AnimatedNumber value={off.data.receipts ?? 0} /> : null, loading: off.isLoading && !off.errorUpdateCount },
    { label: "Forged alerts stopped (counted off-chain)", value: off.data ? <AnimatedNumber value={off.data.forgedBlocked} /> : null, loading: off.isLoading && !off.errorUpdateCount },
    { label: "Reference-market trades proven (on-chain)", value: data ? <AnimatedNumber value={data.verified} /> : null, loading: isLoading && !failed },
  ];
  return (
    <div className="relative overflow-hidden rounded-3xl border border-border/70 bg-card/50">
      <div className="flex items-center justify-between gap-3 border-b border-border/60 px-5 py-3 text-xs text-muted-foreground">
        <span className="flex items-center gap-2">
          <span className="relative flex size-2"><span className="absolute inline-flex size-full animate-ping rounded-full bg-verified opacity-60" /><span className="relative inline-flex size-2 rounded-full bg-verified" /></span>
          Live from Stellar testnet and our API, never typed in
        </span>
        <span className="hidden font-mono sm:inline">nfa_attest · nfa_escrow</span>
      </div>
      <div className="grid grid-cols-2 divide-border/60 md:grid-cols-4 md:divide-x">
        {items.map((it, i) => (
          <motion.div key={it.label} initial={{ opacity: 0, y: 10 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ delay: i * 0.08 }} className="px-5 py-6">
            <div className="font-display text-3xl font-semibold tabular sm:text-4xl">
              {it.value ?? (it.loading ? <Skeleton className="h-9 w-20" /> : <span title="Can't be loaded right now">–</span>)}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{it.label}</p>
          </motion.div>
        ))}
      </div>
      <p className="border-t border-border/60 px-5 py-2.5 text-[11px] text-muted-foreground">
        So far this is our own test activity: demo desk, fictional demo platforms and test scripts. No platform has integrated yet.{" "}
        <Link href="/stats" className="underline underline-offset-2 hover:text-foreground">See who made each number</Link>
      </p>
    </div>
  );
}
