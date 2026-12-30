"use client";

import { ArrowUpRight, ChevronDown } from "lucide-react";
import { contractUrl, shortAddress, txUrl } from "@nofakealert/sdk";
import EVIDENCE from "../../../../../deployments/real-bank-evidence.json";
import { NET } from "@/lib/config";
import { SectionHeading } from "./sections";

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
      <SectionHeading eyebrow="Real banks · real naira" title="Real transfers you can check.">
        The project&apos;s builder made {EVIDENCE.transfers.length} real naira transfers. Stellar testnet accepted {proofs} proofs of the banks&apos; own signed alerts. The naira was real; the USDC is test money.
      </SectionHeading>
      <div className="mx-auto max-w-4xl divide-y rounded-3xl border bg-card/70">
        {EVIDENCE.transfers.map((t) => (
          <details key={t.run} data-testid="real-transfer" className="group">
            <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-5 gap-y-1 px-5 py-4 transition-colors hover:bg-secondary/50 [&::-webkit-details-marker]:hidden">
              <span className="w-24 font-display text-2xl font-semibold tabular text-naira">₦{t.naira.toLocaleString("en-NG")}</span>
              <span className="w-36 font-medium">{banks(t)}</span>
              <span className="order-last w-full text-sm text-muted-foreground sm:order-none sm:w-auto sm:flex-1">{result(t)}</span>
              <span className="ml-auto text-xs text-muted-foreground">{day(t.date)}</span>
              <ChevronDown aria-hidden className="size-4 text-muted-foreground transition-transform group-open:rotate-180" />
            </summary>
            <ul className="space-y-3 px-5 pb-5">
              {t.proofs.map((p) => (
                <li key={p.tx} className="rounded-2xl bg-secondary/60 p-4 text-sm">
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
      <p className="mx-auto mt-4 max-w-4xl text-xs text-muted-foreground">The first proof cost 425 XLM because testnet&apos;s storage rent was unusually high that day; the next cost 0.44.</p>
    </section>
  );
}
