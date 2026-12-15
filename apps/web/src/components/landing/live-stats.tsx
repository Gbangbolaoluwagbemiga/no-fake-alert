"use client";

import { motion } from "motion/react";
import { formatAsset, formatDuration } from "@nofakealert/sdk";
import { Skeleton } from "@/components/ui/skeleton";
import { useStats } from "@/lib/chain";
import { AnimatedNumber } from "@/components/app/animated-number";

export function LiveStats() {
  const { data, isLoading } = useStats();
  const items = [
    { label: "Proof-verified trades", value: data ? <AnimatedNumber value={data.verified} /> : null },
    { label: "USDC settled", value: data ? formatAsset(data.volume).replace(/\.00$/, "") : null },
    { label: "Avg. deal opened → proof release", value: data ? (data.meanReleaseSecs === null ? "—" : formatDuration(data.meanReleaseSecs)) : null },
    { label: "Merchants with ads", value: data ? <AnimatedNumber value={data.merchants} /> : null },
  ];
  return (
    <div className="relative overflow-hidden rounded-3xl border border-border/70 bg-card/50">
      <div className="flex items-center justify-between border-b border-border/60 px-5 py-3 text-xs text-muted-foreground">
        <span className="flex items-center gap-2">
          <span className="relative flex size-2"><span className="absolute inline-flex size-full animate-ping rounded-full bg-verified opacity-60" /><span className="relative inline-flex size-2 rounded-full bg-verified" /></span>
          Live from Stellar testnet: read from the escrow contract, never typed in
        </span>
        <span className="hidden font-mono sm:inline">nfa_escrow</span>
      </div>
      <div className="grid grid-cols-2 divide-border/60 md:grid-cols-4 md:divide-x">
        {items.map((it, i) => (
          <motion.div key={it.label} initial={{ opacity: 0, y: 10 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ delay: i * 0.08 }} className="px-5 py-6">
            <div className="font-display text-3xl font-semibold tabular sm:text-4xl">
              {isLoading || it.value === null ? <Skeleton className="h-9 w-20" /> : it.value}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{it.label}</p>
          </motion.div>
        ))}
      </div>
    </div>
  );
}
