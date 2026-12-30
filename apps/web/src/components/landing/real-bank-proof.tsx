"use client";

import { ArrowUpRight, ChevronDown } from "lucide-react";
import { contractUrl, shortAddress, txUrl } from "@nofakealert/sdk";
import EVIDENCE from "../../../../../deployments/real-bank-evidence.json";
import { NET } from "@/lib/config";
import { Reveal, Roll } from "./scroll";
import { SealMark } from "./seal";

/**
 * The five real naira transfers and their seven proofs, from deployments/real-bank-evidence.json.
 * `verify-claims` checks every field of that file against the ledger, so this list can't drift.
 */
type Transfer = (typeof EVIDENCE.transfers)[number];
const BANK: Record<string, string> = { GTBANK: "GTBank", OPAY: "Opay" };
const DID: Record<string, string> = { submit_proof: "Marked a platform's order paid", release_with_proof: "Released USDC from escrow", claim_paid: "Recorded the payer's claim" };
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const banks = (t: Transfer) => t.proofs.map((p) => BANK[p.bank] ?? p.bank).join(" → ");
const result = (t: Transfer) => (t.proofs.length > 1 ? "Proven from both sides, USDC released" : DID[t.proofs[0]!.function]);

export function RealBankProof() {
  const proofs = EVIDENCE.transfers.reduce((n, t) => n + t.proofs.length, 0);
  return (
    <section id="real-bank" className="mx-auto max-w-7xl scroll-mt-20 px-4 py-20 sm:px-6">
      <div className="grid items-end gap-x-16 gap-y-6 lg:grid-cols-2">
        <Reveal><h2 className="text-balance font-display text-[1.9rem] font-medium leading-[1.08] sm:text-[2.75rem]">Proven with real money from real banks</h2></Reveal>
        <p className="max-w-lg text-pretty text-lg leading-relaxed text-muted-foreground">The project&apos;s builder made {EVIDENCE.transfers.length} real naira transfers, and Stellar testnet accepted {proofs} proofs of the banks&apos; own signed alerts. Each seal is drawn from its transaction. The naira was real; the USDC is test money.</p>
      </div>
      <div className="mt-12 divide-y border-y">
        {EVIDENCE.transfers.map((t) => (
          <details key={t.run} data-testid="real-transfer" className="group">
            <summary className="flex cursor-pointer list-none items-center gap-x-5 py-5 transition-colors hover:bg-secondary/40 sm:gap-x-8 [&::-webkit-details-marker]:hidden">
              <Roll className="size-16 sm:size-20"><SealMark seed={t.proofs[0]!.tx} className="w-full" /></Roll>
              <span className="grid min-w-0 flex-1 items-baseline gap-x-8 gap-y-0.5 sm:grid-cols-[9rem_11rem_1fr_auto]">
                <span className="font-display text-xl font-medium tabular sm:text-2xl">₦{t.naira.toLocaleString("en-NG")}</span>
                <span className="font-medium">{banks(t)}</span>
                <span className="text-sm text-muted-foreground sm:text-base">{result(t)}</span>
                <span className="text-sm text-muted-foreground">{day(t.date)}</span>
              </span>
              <ChevronDown aria-hidden className="size-5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
            </summary>
            <ul className="grid gap-3 pb-6 md:grid-cols-2">
              {t.proofs.map((p) => (
                <li key={p.tx} className="rounded-md bg-secondary/60 p-4 text-sm">
                  <p className="font-medium">{BANK[p.bank] ?? p.bank} {p.alert} alert: {lower(DID[p.function] ?? p.function)}{p.usdc ? ` (${Number(p.usdc)} test USDC)` : ""}</p>
                  <p className="mt-1 text-xs text-muted-foreground">Circuit <span className="font-mono">{p.circuit}</span> · call <span className="font-mono">{p.function}</span> · fee {Number(p.fee_xlm).toFixed(p.fee_xlm.startsWith("0.0") ? 3 : 2)} XLM</p>
                  <p className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs">
                    <a className="inline-flex items-center gap-1 text-verified underline underline-offset-4" href={txUrl(NET, p.tx)} target="_blank" rel="noreferrer">Transaction {p.tx.slice(0, 8)}…{p.tx.slice(-4)} <ArrowUpRight className="size-3" /></a>
                    <a className="inline-flex items-center gap-1 text-verified underline underline-offset-4" href={contractUrl(NET, p.contract)} target="_blank" rel="noreferrer">Contract {shortAddress(p.contract)} <ArrowUpRight className="size-3" /></a>
                  </p>
                </li>
              ))}
            </ul>
          </details>
        ))}
      </div>
      <p className="mt-4 text-sm text-muted-foreground">The first proof cost 425 XLM because testnet&apos;s storage rent was unusually high that day; the next cost 0.44.</p>
    </section>
  );
}
