"use client";

import Link from "next/link";
import { motion } from "motion/react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, BadgeCheck, Check, Download, EyeOff, Printer, ShieldCheck } from "lucide-react";
import { TESTNET, assetSymbol, bytesToHex, decodeReference, formatAsset, formatDuration, formatNaira, shortAddress, stateName, txUrl } from "@nofakealert/sdk";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { LoadError, neverLoaded } from "@/components/app/load-error";
import { CopyButton } from "@/components/app/copy";
import { LogoMark } from "@/components/logo";
import { chain, useDeal, useReleaseTx } from "@/lib/chain";
import { useDealJobs } from "@/lib/api";
import { NET } from "@/lib/config";
import { receiptPdf } from "@/lib/receipt-pdf";

const hex = (b: Uint8Array) => bytesToHex(b);
const creditCircuit = (bankId: string) => (bankId === "GTBANK" ? NET.circuits.gtbankCredit : NET.circuits.testbankCredit);

export function ProofReceipt({ id }: { id: string }) {
  const dealId = /^\d+$/.test(id) ? BigInt(id) : null;
  const deal = useDeal(dealId, false);
  const jobs = useDealJobs(id, false);
  const keys = useQuery({ queryKey: ["keys", deal.data?.recipient.bank_id], queryFn: () => chain.keys(deal.data!.recipient.bank_id), enabled: !!deal.data });
  const d = deal.data;
  const job = (jobs.data?.jobs ?? []).find((j) => j.tx);
  const releaseTx = useReleaseTx(d, job?.tx);

  if (dealId === null) return <p className="p-10 text-center text-muted-foreground">Not a deal number.</p>;
  if (neverLoaded(deal)) return <div className="mx-auto max-w-3xl px-4 py-12"><LoadError what="this receipt" detail="The deal may not exist, or Stellar testnet isn't answering." onRetry={() => void deal.refetch()} /></div>;
  if (!d) return <div className="mx-auto max-w-3xl px-4 py-12"><Skeleton className="h-[640px] rounded-3xl" /></div>;

  const proved = job?.steps.find((s) => s.step === "proved") as { witnessMs: number; proveMs: number } | undefined;
  const released = d.state === 3;
  const byProof = released && d.nullifiers.length > 0;
  const key = keys.data?.find((k) => !k.revoked);
  const nullifier = d.nullifiers[0] ? hex(d.nullifiers[0]) : null;

  const proven: Array<[string, React.ReactNode]> = [
    ["Bank", <span key="b">{d.recipient.bank_id === "TESTBANK" ? "TestBank (fictional test bank)" : d.recipient.bank_id} <span className="text-muted-foreground">· key in the on-chain registry</span></span>],
    ["Alert type", "Credit (money received)"],
    ["Amount", <span key="a" className="font-semibold text-naira">{formatNaira(d.naira_kobo)} exactly</span>],
    ["Paid to", <span key="p">account ****{String(d.recipient.last4).padStart(4, "0")}, the deal&apos;s recipient (salted inbox hash matched)</span>],
    ["Reference", <span key="r" className="font-mono">{decodeReference(d.reference) ?? "–"}</span>],
    ["Dated", "after the deal was opened"],
  ];
  const hidden = ["The email body and every other header", "The recipient's email address (only a salted hash)", "The sender's account number", "Balances and other transactions"];

  return (
    <div className="relative">
      <div className="bg-aurora absolute inset-x-0 top-0 -z-10 h-96 print:hidden" />
      <div className="mx-auto max-w-3xl px-4 py-10 sm:py-14">
        <div className="mb-6 flex items-center justify-between print:hidden">
          <Link href={`/deal/${id}`} className="text-sm text-muted-foreground hover:text-foreground">← Deal #{id}</Link>
          <div className="flex gap-2">
            {byProof && (
              <Button variant="outline" size="sm" className="gap-2" onClick={async () => {
                const bytes = await receiptPdf({
                  dealId: id, usdc: formatAsset(d.amount), asset: assetSymbol(TESTNET, d.asset), nairaKobo: d.naira_kobo,
                  bank: d.recipient.bank_id === "TESTBANK" ? "TestBank (fictional test bank), key in the on-chain registry" : d.recipient.bank_id,
                  last4: String(d.recipient.last4).padStart(4, "0"), reference: decodeReference(d.reference), payer: d.payer,
                  releaseTx: releaseTx ?? null, nullifier, circuit: `${creditCircuit(d.recipient.bank_id)} (UltraHonk, nfa_verifier)`, escrow: NET.contracts.escrow,
                  releasedAfter: d.settled_at > 0n ? formatDuration(Number(d.settled_at - d.created_at)) : null,
                  url: `${window.location.origin}/proof/${id}`, explorerTx: releaseTx ? txUrl(NET, releaseTx) : null,
                });
                const a = document.createElement("a");
                a.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
                a.download = `nfa-receipt-deal-${id}.pdf`;
                a.click();
                setTimeout(() => URL.revokeObjectURL(a.href), 5_000);
              }}><Download /> Download PDF</Button>
            )}
            <Button variant="ghost" size="sm" className="gap-2" onClick={() => window.print()}><Printer /> Print</Button>
          </div>
        </div>

        <motion.article initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} className="relative overflow-hidden rounded-[2rem] border bg-card shadow-2xl print:shadow-none">
          <div className="relative border-b border-dashed p-7 sm:p-9">
            <div className="bg-grid absolute inset-0 opacity-40" />
            <div className="relative flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2"><LogoMark /><span className="font-display font-semibold">Proof receipt</span></div>
                <p className="mt-6 text-sm text-muted-foreground">Deal #{id} · {released ? "Released" : stateName(d.state)}</p>
                <p className="font-display text-5xl font-semibold tabular">{formatAsset(d.amount)} <span className="text-verified">{assetSymbol(TESTNET, d.asset)}</span></p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {byProof ? <>released to {shortAddress(d.payer, 6)} because a bank alert was proven on Stellar{d.settled_at > 0n && <>, {formatDuration(Number(d.settled_at - d.created_at))} after the deal opened</>}.</> : "Not released by a proof (yet)."}
                </p>
              </div>
              {byProof && (
                <motion.div initial={{ scale: 1.8, rotate: -20, opacity: 0 }} animate={{ scale: 1, rotate: -10, opacity: 1 }} transition={{ type: "spring", stiffness: 300, damping: 14, delay: 0.3 }}
                  className="hidden shrink-0 items-center gap-1.5 rounded-xl border-2 border-verified px-3 py-1.5 font-display text-lg font-bold tracking-widest text-verified sm:flex">
                  <BadgeCheck className="size-5" /> VERIFIED
                </motion.div>
              )}
            </div>
          </div>

          <div className="grid gap-0 sm:grid-cols-[1.4fr_1fr]">
            <section className="border-b p-7 sm:border-b-0 sm:border-r sm:p-9">
              <p className="mb-4 flex items-center gap-2 text-sm font-semibold text-verified"><Check className="size-4" /> Proven</p>
              <dl className="space-y-3 text-sm">
                {proven.map(([k, v]) => (
                  <div key={k} className="grid grid-cols-[96px_1fr] gap-3"><dt className="text-muted-foreground">{k}</dt><dd>{v}</dd></div>
                ))}
              </dl>
            </section>
            <section className="p-7 sm:p-9">
              <p className="mb-4 flex items-center gap-2 text-sm font-semibold text-muted-foreground"><EyeOff className="size-4" /> Never sent or published</p>
              <ul className="space-y-3 text-sm text-muted-foreground">
                {hidden.map((h) => <li key={h} className="flex gap-2"><span className="mt-2 h-1.5 w-6 shrink-0 rounded bg-muted-foreground/40 blur-[1px]" />{h}</li>)}
              </ul>
              <p className="mt-4 text-[11px] text-muted-foreground">The email was proven on the merchant&apos;s own machine and never sent anywhere; the chain holds only the proof and the outputs on the left. The proof is zero-knowledge: it reveals nothing about the email beyond those outputs.</p>
            </section>
          </div>

          <section className="space-y-3 border-t bg-background/40 p-7 font-mono text-xs sm:p-9">
            <Field k="Release tx" v={releaseTx ? <a className="inline-flex items-center gap-1 text-verified hover:underline" href={txUrl(NET, releaseTx)} target="_blank" rel="noreferrer">{shortAddress(releaseTx, 10)} <ArrowUpRight className="size-3" /></a> : released ? "looking up the DealReleased event…" : "not released"} copy={releaseTx ?? undefined} />
            <Field k="Nullifier" v={nullifier ? shortAddress(nullifier, 12) : "–"} copy={nullifier ?? undefined} />
            <Field k="Circuit" v={`${creditCircuit(d.recipient.bank_id)} (UltraHonk, verified by nfa_verifier)`} />
            <Field k="Bank key" v={key ? `${shortAddress(hex(key.key_hash), 10)} · RSA-${key.key_bits} · s=${key.selector}` : "–"} copy={key ? hex(key.key_hash) : undefined} />
            <Field k="Escrow" v={<a className="hover:underline" href={`${NET.explorer}/contract/${NET.contracts.escrow}`} target="_blank" rel="noreferrer">{shortAddress(NET.contracts.escrow, 10)}</a>} />
            {proved && <Field k="Proving" v={`${((proved.witnessMs + proved.proveMs) / 1000).toFixed(1)}s natively by the merchant's Teller`} />}
          </section>
          <div className="flex items-center gap-2 border-t p-5 text-xs text-muted-foreground sm:px-9">
            <ShieldCheck className="size-4 text-verified" /> Anyone can check this on Stellar testnet: the proof, the key and the nullifier are all on-chain.
          </div>
        </motion.article>
      </div>
    </div>
  );
}

function Field({ k, v, copy }: { k: string; v: React.ReactNode; copy?: string | undefined }) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-24 shrink-0 text-muted-foreground">{k}</span>
      <span className="min-w-0 flex-1 truncate">{v}</span>
      {copy && <CopyButton value={copy} label={k} className="size-7 print:hidden" />}
    </div>
  );
}
