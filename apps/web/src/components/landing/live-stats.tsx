"use client";

import Link from "next/link";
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
    <section aria-label="Live numbers" className="border-y">
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        <div className="grid grid-cols-2 gap-x-6 gap-y-8 py-10 md:grid-cols-4">
          {items.map((it) => (
            <div key={it.label}>
              <div className="font-display text-4xl font-medium tabular sm:text-5xl">
                {it.value ?? (it.loading ? <Skeleton className="h-10 w-24" /> : <span title="Can't be loaded right now">–</span>)}
              </div>
              <p className="mt-2 max-w-[16em] text-sm text-muted-foreground">{it.label}</p>
            </div>
          ))}
        </div>
        <p className="border-t py-4 text-sm text-muted-foreground">
          Read live from Stellar testnet and our API. It&apos;s all our own test activity so far.{" "}
          <Link href="/stats" className="underline underline-offset-4 hover:text-foreground">See who made each number</Link>
        </p>
      </div>
    </section>
  );
}
