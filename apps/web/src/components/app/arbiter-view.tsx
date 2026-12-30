"use client";

import { useState } from "react";
import Link from "next/link";
import { motion } from "motion/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, Gavel, Hash, Loader2, Scale, ShieldX, Timer, UserCheck } from "lucide-react";
import { toast } from "sonner";
import { bytesToHex, DEAL_STATE_LABEL, decodeReference, formatAsset, formatDuration, formatNaira, shortAddress, stateName, type DealView } from "@nofakealert/sdk";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { LoadError, neverLoaded } from "@/components/app/load-error";
import { chain, useRecentDeals } from "@/lib/chain";
import { api } from "@/lib/api";
import { arbitrationWriter } from "@/lib/actions";
import { useWallet } from "@/lib/wallet";
import { cn } from "@/lib/utils";

const now = () => Math.floor(Date.now() / 1000);

export function ArbiterView() {
  const open = useQuery({ queryKey: ["open-disputes"], queryFn: () => chain.openDisputes(), refetchInterval: 8_000 });
  const arbiters = useQuery({ queryKey: ["arbiters"], queryFn: () => chain.arbiters() });
  const demo = useQuery({ queryKey: ["demo-arbiter"], queryFn: api.arbiter, retry: 1 });
  return (
    <div className="relative">
      <div className="bg-aurora absolute inset-x-0 top-0 -z-10 h-80" />
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 sm:py-14">
        <p className="mb-2 text-xs font-semibold uppercase tracking-[0.2em] text-verified">Arbiter console</p>
        <h1 className="font-display text-4xl font-semibold sm:text-5xl">Rule on evidence, not on vibes.</h1>
        <p className="mt-3 max-w-3xl text-muted-foreground">
          Every open dispute in nfa_arbitration. The payer&apos;s debit proof put a hash of the bank&apos;s session ID on-chain; when the payer reveals the ID, this console checks it against that hash, so the transfer can be traced with the banks.
        </p>
        <div className="mt-6 flex flex-wrap gap-3 text-xs text-muted-foreground">
          <span className="rounded-full border px-3 py-1">{arbiters.data?.length ?? "–"} registered arbiter(s)</span>
          {demo.data && <span className="rounded-full border border-naira/30 px-3 py-1 text-naira">Demo arbiter {shortAddress(demo.data.demoArbiter)} is hosted by the API (testnet)</span>}
        </div>
        <div className="mt-8 space-y-5">
          {open.isLoading && !neverLoaded(open) && <Skeleton className="h-56 rounded-3xl" />}
          {neverLoaded(open) && <LoadError what="the open disputes" onRetry={() => void open.refetch()} />}
          {open.data?.length === 0 && <p className="rounded-3xl border border-dashed p-10 text-center text-muted-foreground">No open disputes right now. Open one from a deal: prove a debit, then let the merchant&apos;s Teller flag it.</p>}
          {(open.data ?? []).map((id) => <DisputeCard key={id.toString()} dealId={id} demoArbiter={demo.data?.demoArbiter} />)}
        </div>
      </div>
    </div>
  );
}

function DisputeCard({ dealId, demoArbiter }: { dealId: bigint; demoArbiter: string | undefined }) {
  const w = useWallet();
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const q = useQuery({ queryKey: ["arb", dealId.toString()], queryFn: async () => ({ d: await chain.dispute(dealId), deal: await chain.deal(dealId) }), refetchInterval: 8_000 });
  const ev = useQuery({ queryKey: ["evidence", dealId.toString()], queryFn: () => api.evidence(dealId.toString()), refetchInterval: 10_000 });
  if (!q.data) return <Skeleton className="h-56 rounded-3xl" />;
  const { d, deal } = q.data;
  const onchain = new Set(d.evidence.map((e) => bytesToHex(e.uri_hash)));
  const assignedToDemo = !!d.arbiter && d.arbiter === demoArbiter;
  const assignedToMe = !!d.arbiter && d.arbiter === w.address;
  const canDefault = d.payer_bond_required && !d.bond_matched && now() > Number(d.match_by);
  const canReassign = !!d.arbiter && now() > Number(d.rule_by);

  const act = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    const t = toast.loading(`${label}…`);
    try { await fn(); toast.success(`${label}: done`, { id: t }); await qc.invalidateQueries(); }
    catch (e) { toast.error((e as Error).message, { id: t }); }
    finally { setBusy(null); }
  };
  const rule = (winner: "payer" | "locker") =>
    act(`Ruling for the ${winner === "payer" ? "payer" : "merchant"}`, async () => {
      if (assignedToMe) await w.submit(await arbitrationWriter().rule({ deal_id: dealId, winner: winner === "payer" ? 0 : 1 }));
      else await api.rule(dealId.toString(), winner);
    });

  return (
    <motion.div layout initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="rounded-3xl border bg-card/70 p-6">
      <div className="flex flex-wrap items-center gap-3">
        <Scale className="size-5 text-forged" />
        <Link href={`/deal/${dealId}`} className="font-display text-xl font-semibold hover:underline">Deal #{dealId.toString()}</Link>
        <span className="font-semibold text-naira tabular">{formatNaira(deal.naira_kobo)}</span>
        <span className="text-sm text-muted-foreground">{formatAsset(deal.amount)} USDC · {decodeReference(deal.reference)}</span>
        <span className="ml-auto rounded-full border px-2.5 py-0.5 text-xs">{d.payer_bond_required ? "Bonded flag" : "Escalation"}</span>
      </div>
      <div className="mt-4 grid gap-3 text-sm md:grid-cols-4">
        <Info icon={UserCheck} k="Payer" v={shortAddress(deal.payer, 6)} />
        <Info icon={UserCheck} k="Merchant" v={shortAddress(deal.locker, 6)} />
        <Info icon={Gavel} k="Arbiter" v={d.arbiter ? `${shortAddress(d.arbiter)}${assignedToDemo ? " (demo)" : assignedToMe ? " (you)" : ""}` : "unassigned"} />
        <Info icon={Timer} k={d.bond_matched || !d.payer_bond_required ? "Rule by" : "Bond match by"}
          v={(() => { const t = Number(d.bond_matched || !d.payer_bond_required ? d.rule_by : d.match_by) - now(); return t > 0 ? `in ${formatDuration(t)}` : "passed"; })()} />
      </div>

      <div className="mt-5">
        <p className="mb-2 text-sm font-medium">Evidence</p>
        {(ev.data?.bundles ?? []).length === 0 && <p className="text-sm text-muted-foreground">None submitted yet.</p>}
        <div className="grid gap-2 md:grid-cols-2">
          {(ev.data?.bundles ?? []).map((b) => (
            <div key={b.hash} className="rounded-2xl border bg-background/50 p-3 text-xs">
              <div className="flex items-center gap-2">
                <span className="font-medium capitalize">{b.by === "locker" ? "merchant" : b.by}</span>
                <span className={cn("ml-auto flex items-center gap-1", onchain.has(b.hash) ? "text-verified" : "text-muted-foreground")}>
                  <Hash className="size-3" /> {onchain.has(b.hash) ? "hash on-chain" : "not on-chain"}
                </span>
              </div>
              {b.body.note && <p className="mt-1.5 text-muted-foreground">{b.body.note}</p>}
              {b.body.sessionId && (
                <p className={cn("mt-1.5 flex items-center gap-1 font-medium", b.sessionCheck === "match" ? "text-verified" : "text-forged")}>
                  {b.sessionCheck === "match" ? <BadgeCheck className="size-3.5" /> : <ShieldX className="size-3.5" />}
                  Session {b.body.sessionId.slice(0, 6)}…{b.body.sessionId.slice(-4)} {b.sessionCheck === "match" ? "matches the debit proof" : "doesn't match the debit proof"}
                </p>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="mt-5 flex flex-wrap gap-2">
        {(assignedToDemo || assignedToMe) && (
          <>
            <Button disabled={!!busy} className="gap-2" onClick={() => rule("payer")}>{busy?.includes("payer") ? <Loader2 className="animate-spin" /> : <Gavel />} Rule for the payer</Button>
            <Button disabled={!!busy} variant="outline" className="gap-2" onClick={() => rule("locker")}>{busy?.includes("merchant") ? <Loader2 className="animate-spin" /> : <Gavel />} Rule for the merchant</Button>
          </>
        )}
        {canDefault && <Button variant="outline" disabled={!!busy || !w.address} onClick={() => act("Default ruling", async () => w.submit(await arbitrationWriter().default_ruling({ deal_id: dealId })))}>Apply default ruling (bond not matched)</Button>}
        {canReassign && <Button variant="outline" disabled={!!busy || !w.address} onClick={() => act("Reassigning", async () => w.submit(await arbitrationWriter().reassign({ deal_id: dealId })))}>Reassign (arbiter missed the deadline)</Button>}
        {!d.arbiter && d.payer_bond_required && !d.bond_matched && !canDefault && <p className="text-xs text-muted-foreground">Waiting for the payer to match the bond.</p>}
      </div>
    </motion.div>
  );
}

function Info({ icon: Icon, k, v }: { icon: typeof Gavel; k: string; v: React.ReactNode }) {
  return <div className="rounded-xl border bg-background/40 p-3"><p className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-muted-foreground"><Icon className="size-3" /> {k}</p><p className="mt-0.5 font-medium">{v}</p></div>;
}

/** Dispute centre: every deal that left the happy path, newest first. */
export function DisputesView() {
  const w = useWallet();
  const deals = useRecentDeals(150);
  const list = (deals.data ?? []).filter((d) => d.state === 1 || d.state === 2 || d.state === 5 || (d.state === 3 && d.paid_claimed_at > 0n));
  const mine = (d: DealView) => !!w.address && (d.payer === w.address || d.locker === w.address);
  return (
    <div className="relative">
      <div className="bg-aurora absolute inset-x-0 top-0 -z-10 h-80" />
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 sm:py-14">
        <p className="mb-2 text-xs font-semibold uppercase tracking-[0.2em] text-verified">Dispute centre</p>
        <h1 className="font-display text-4xl font-semibold sm:text-5xl">When the money doesn&apos;t land.</h1>
        <p className="mt-3 max-w-3xl text-muted-foreground">Payment claims proven by debit alerts, bonded &ldquo;not received&rdquo; flags, arbiter rulings and late credits. Each row opens the deal&apos;s full timeline.</p>
        <div className="mt-8 overflow-hidden rounded-3xl border bg-card/70">
          {deals.isLoading && !neverLoaded(deals) && <div className="p-5"><Skeleton className="h-24" /></div>}
          {neverLoaded(deals) && <LoadError what="the disputes" onRetry={() => void deals.refetch()} className="m-5" />}
          {deals.data && list.length === 0 && <p className="p-10 text-center text-muted-foreground">No claims or disputes yet.</p>}
          {list.map((d) => (
            <Link key={d.id.toString()} href={`/deal/${d.id}`} className="flex flex-wrap items-center gap-4 border-b px-5 py-4 text-sm last:border-0 hover:bg-secondary/50">
              <span className="font-mono">#{d.id.toString()}</span>
              <span className="font-medium text-naira tabular">{formatNaira(d.naira_kobo)}</span>
              <span className="text-muted-foreground">{formatAsset(d.amount)} USDC</span>
              {mine(d) && <span className="rounded-full border border-stellar/40 px-2 py-0.5 text-[11px] text-stellar">yours</span>}
              <span className={cn("ml-auto rounded-full border px-2.5 py-0.5 text-xs", d.state === 2 ? "border-forged/40 text-forged" : d.state === 1 ? "border-naira/40 text-naira" : "border-verified/40 text-verified")}>{DEAL_STATE_LABEL[stateName(d.state)]}</span>
            </Link>
          ))}
        </div>
        <div className="mt-6 flex gap-3">
          <Button asChild variant="outline" className="gap-2"><Link href="/arbiter"><Gavel /> Arbiter console</Link></Button>
        </div>
      </div>
    </div>
  );
}
