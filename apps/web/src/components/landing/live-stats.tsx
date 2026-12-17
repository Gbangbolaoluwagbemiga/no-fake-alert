"use client";

import Link from "next/link";
import { motion } from "motion/react";
import { useQuery } from "@tanstack/react-query";
import { formatAsset, formatDuration } from "@nofakealert/sdk";
import { Skeleton } from "@/components/ui/skeleton";
import { useStats } from "@/lib/chain";
import { api } from "@/lib/api";
import { AnimatedNumber } from "@/components/app/animated-number";

/**
 * Live counters. Platform orders come from nfa_attest's payment_verified events (indexed by the
 * API); the reference market's figures are read from the escrow. All of it is our own test
 * activity so far, and the footer says so and links to the split on /stats.
 */
export function LiveStats() {
  const { data, isLoading } = useStats();
  const origin = useQuery({ queryKey: ["origin"], queryFn: api.origin, refetchInterval: 60_000, retry: 1 });
  const items = [
    { label: "Platform orders proven paid", value: origin.data ? <AnimatedNumber value={origin.data.platformProofs} /> : null, loading: origin.isLoading },
    { label: "Reference-market trades proven", value: data ? <AnimatedNumber value={data.verified} /> : null, loading: isLoading },
    { label: "Avg. deal opened → proof release", value: data ? (data.meanReleaseSecs === null ? "—" : formatDuration(data.meanReleaseSecs)) : null, loading: isLoading },
    { label: "USDC settled (reference market)", value: data ? formatAsset(data.volume).replace(/\.00$/, "") : null, loading: isLoading },
  ];
  return (
    <div className="relative overflow-hidden rounded-3xl border border-border/70 bg-card/50">
      <div className="flex items-center justify-between gap-3 border-b border-border/60 px-5 py-3 text-xs text-muted-foreground">
        <span className="flex items-center gap-2">
          <span className="relative flex size-2"><span className="absolute inline-flex size-full animate-ping rounded-full bg-verified opacity-60" /><span className="relative inline-flex size-2 rounded-full bg-verified" /></span>
          Live from Stellar testnet: read from the contracts and their events, never typed in
        </span>
        <span className="hidden font-mono sm:inline">nfa_attest · nfa_escrow</span>
      </div>
      <div className="grid grid-cols-2 divide-border/60 md:grid-cols-4 md:divide-x">
        {items.map((it, i) => (
          <motion.div key={it.label} initial={{ opacity: 0, y: 10 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ delay: i * 0.08 }} className="px-5 py-6">
            <div className="font-display text-3xl font-semibold tabular sm:text-4xl">
              {it.loading || it.value === null ? <Skeleton className="h-9 w-20" /> : it.value}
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
