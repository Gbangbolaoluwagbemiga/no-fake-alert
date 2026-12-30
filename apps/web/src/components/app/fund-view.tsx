"use client";

import { useState } from "react";
import { motion } from "motion/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Blocks, HandCoins, Loader2, School, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { PayWithNaira } from "@nofakealert/checkout";
import { contractUrl, decodeReference, formatAsset, formatNaira, shortAddress, txUrl, type PledgeView } from "@nofakealert/sdk";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { LoadError, neverLoaded } from "@/components/app/load-error";
import { ConnectButton } from "@/components/app/connect-button";
import { api } from "@/lib/api";
import { chain } from "@/lib/chain";
import { pledge } from "@/lib/actions";
import { NET } from "@/lib/config";
import { useWallet } from "@/lib/wallet";
import { useTestbankAccount } from "@/hooks/use-testbank-account";
import { TestbankAccount } from "@/components/app/testbank-account";

const RUST = `let facts = verify_naira_payment(&env, &verifier, &registry,
    &circuit_id, &proof, &inputs, &Expected {
        bank_id: c.recipient.bank_id.clone(),
        kind: AlertKind::Credit,            // the school's own credit alert
        amount_kobo: p.amount_kobo,         // exactly what was pledged
        not_before: p.created_at,           // no old transfers
        recipient_email_hash: Some(c.recipient.email_hash.clone()),
        recipient_last4: c.recipient.last4,
        recipient_name_hash: None,
        reference: p.reference.clone(),
    })?;
VerifierClient::new(&env, &verifier)       // one alert, one use, across every app
    .consume_nullifier(&me, &facts.nullifier);
token.transfer(&me, &c.beneficiary, &matched);`;

export function FundView() {
  const info = useQuery({ queryKey: ["fund-info"], queryFn: api.fund, retry: 1 });
  const id = info.data?.campaignId ?? null;
  const campaign = useQuery({ queryKey: ["campaign", id], queryFn: () => chain.campaign(id!), enabled: id !== null, refetchInterval: 10_000 });
  const recent = useQuery({
    queryKey: ["pledges", id],
    enabled: id !== null,
    refetchInterval: 10_000,
    queryFn: async () => {
      const n = Number(await chain.pledgeCount());
      const out: PledgeView[] = [];
      for (let i = n - 1; i >= 0 && out.length < 8 && i >= n - 40; i--) {
        const p = await chain.pledge(i);
        if (p.campaign_id === id && p.settled) out.push(p);
      }
      return out;
    },
  });
  const c = campaign.data;
  const total = c ? c.budget + c.matched_total : 0n;
  const pct = c && total > 0n ? Number((c.matched_total * 1000n) / total) / 10 : 0;

  return (
    <div className="relative">
      <div className="bg-aurora absolute inset-x-0 top-0 -z-10 h-80" />
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 sm:py-14">
        <p className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.2em] text-verified"><Blocks className="size-4" /> Built on No Fake Alert</p>
        <h1 className="font-display text-4xl font-semibold sm:text-5xl">Naira Match Fund</h1>
        <p className="mt-3 max-w-3xl text-muted-foreground">
          A second app, not a P2P market: a sponsor&apos;s USDC matches every naira donation to a school&apos;s bank account, and pays out only when a proof of the school&apos;s DKIM-signed bank alert, verified on Stellar, shows the money arrived. Its contract knows nothing about trading. All the bank logic is one call to <code className="rounded bg-secondary px-1.5 py-0.5 text-xs">verify_naira_payment()</code>.
        </p>
        <div className="mt-8 grid gap-6 lg:grid-cols-[1.1fr_1fr]">
          <div className="space-y-6">
            {info.isError && <p className="rounded-3xl border border-dashed p-8 text-muted-foreground">The match fund demo isn&apos;t reachable right now: {(info.error as Error).message}</p>}
            {neverLoaded(campaign) && <LoadError what="the campaign" onRetry={() => void campaign.refetch()} />}
            {(info.isLoading || (id !== null && !c && !neverLoaded(campaign))) && <Skeleton className="h-64 rounded-3xl" />}
            {info.data && !info.data.ready && <p className="rounded-3xl border border-dashed p-8 text-muted-foreground">The demo sponsor is setting up a campaign{info.data.error ? `: ${info.data.error}` : "…"}</p>}
            {c && info.data && (
              <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="rounded-3xl border bg-card/70 p-6">
                <div className="flex items-start gap-3">
                  <School className="shrink-0 mt-1 size-6 text-naira" />
                  <div>
                    <h2 className="font-display text-2xl font-semibold">{c.title}</h2>
                    <p className="text-sm text-muted-foreground">Beneficiary {info.data.school.name} · {info.data.school.bank} · Stellar {shortAddress(c.beneficiary)}</p>
                  </div>
                </div>
                <div className="mt-6 grid sm:grid-cols-3 gap-4 text-center">
                  <Stat label="USDC matched" value={formatAsset(c.matched_total)} />
                  <Stat label="Naira proven" value={formatNaira(c.naira_total_kobo)} />
                  <Stat label="Donations" value={String(c.donations)} />
                </div>
                <div className="mt-5 h-2 overflow-hidden rounded-full bg-secondary" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Number(pct)} aria-label="Match budget used">
                  <motion.div className="h-full bg-verified" initial={{ width: 0 }} animate={{ width: `${pct}%` }} transition={{ duration: 0.8 }} />
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  {formatAsset(c.budget)} USDC left to match at ₦{(Number(c.rate_kobo) / 100).toLocaleString()}/USDC, {c.match_bps / 100}% · ends {new Date(Number(c.deadline) * 1000).toLocaleDateString()} ·{" "}
                  <a className="underline" href={contractUrl(NET, info.data.contract)} target="_blank" rel="noreferrer">contract</a>
                </p>
              </motion.div>
            )}
            <div className="rounded-3xl border bg-card/70 p-6">
              <h3 className="mb-3 flex items-center gap-2 font-semibold"><Sparkles className="size-4 text-verified" /> Recent proven donations</h3>
              {neverLoaded(recent) && <LoadError what="recent donations" onRetry={() => void recent.refetch()} />}
              {recent.data?.length === 0 && <p className="text-sm text-muted-foreground">None yet. Be the first.</p>}
              <ul className="divide-y text-sm">
                {(recent.data ?? []).map((p) => (
                  <li key={p.id.toString()} className="flex items-center justify-between py-2">
                    <span className="tabular">{formatNaira(p.amount_kobo)} <span className="text-muted-foreground">· {decodeReference(p.reference)}</span></span>
                    <span className="font-semibold text-verified tabular">+{formatAsset(p.matched)} USDC</span>
                  </li>
                ))}
              </ul>
            </div>
            <details className="rounded-3xl border bg-card/70 p-6">
              <summary className="cursor-pointer font-semibold">The whole integration (Rust, contracts/nfa-match-fund)</summary>
              <pre tabIndex={0} role="region" aria-label="Code sample" className="mt-4 overflow-x-auto rounded-2xl bg-secondary p-4 text-xs leading-relaxed"><code>{RUST}</code></pre>
            </details>
          </div>
          {info.data && id !== null && <Donate campaignId={id} school={info.data.school} />}
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 items-baseline justify-between gap-3 rounded-2xl bg-secondary/60 px-4 py-2.5 sm:flex-col-reverse sm:items-center sm:justify-end sm:gap-0 sm:p-3">
      <div className="text-[11px] uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className="font-display text-base font-semibold tabular sm:text-xl">{value}</div>
    </div>
  );
}

function Donate({ campaignId, school }: { campaignId: number; school: { name: string; bank: string; accountNumber: string } }) {
  const w = useWallet();
  const qc = useQueryClient();
  const [naira, setNaira] = useState("25000");
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<{ id: bigint; kobo: bigint; reference: string } | null>(null);
  const tb = useTestbankAccount(w.address);

  const start = async () => {
    const n = Number(naira.replace(/,/g, ""));
    if (!Number.isInteger(n) || n < 1 || n > 10_000_000) return toast.error("Enter a whole naira amount between ₦1 and ₦10,000,000.");
    if (!w.address) return toast.error("Connect a passkey wallet first.");
    setBusy(true);
    const t = toast.loading("Recording your pledge on Stellar…");
    try {
      const kobo = BigInt(n) * 100n;
      const r = await pledge(w.submit as never, campaignId, w.address, kobo);
      const p = await chain.pledge(r.pledgeId);
      setPending({ id: r.pledgeId, kobo, reference: decodeReference(p.reference) ?? "" });
      toast.success("Pledge recorded. Now pay the school.", { id: t, description: <a href={txUrl(NET, r.hash)} target="_blank" rel="noreferrer">View transaction</a> });
    } catch (e) {
      toast.error((e as Error).message, { id: t });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-3xl border bg-card/70 p-6">
        <h3 className="flex items-center gap-2 font-display text-xl font-semibold"><HandCoins className="size-5 text-naira" /> Donate in naira</h3>
        <p className="mt-1 text-sm text-muted-foreground">1. Pledge an amount (fees sponsored). 2. Pay the school by bank transfer. 3. The school&apos;s Teller proves its credit alert and the sponsor&apos;s USDC is matched on-chain.</p>
        {!w.address ? (
          <div className="mt-4"><ConnectButton size="default" /></div>
        ) : !pending ? (
          <div className="mt-4 flex gap-2">
            <div className="relative flex-1">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">₦</span>
              <Input aria-label="Amount in naira" inputMode="numeric" className="pl-7" value={naira} onChange={(e) => setNaira(e.target.value)} />
            </div>
            <Button disabled={busy} onClick={start}>{busy ? <Loader2 className="animate-spin" /> : null} Pledge</Button>
          </div>
        ) : (
          <Button variant="ghost" size="sm" className="mt-3" onClick={() => setPending(null)}>Start another donation</Button>
        )}
      </div>
      {pending && (
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
          <TestbankAccount tb={tb} needKobo={pending.kobo} className="mb-3" />
          <PayWithNaira
            request={{ amountKobo: pending.kobo, reference: pending.reference, payee: { bank: school.bank, accountName: school.name, accountNumber: school.accountNumber } }}
            paidLabel="Pay with TestBank (demo)"
            onPaid={async () => {
              if (!tb.token) throw new Error("Get test naira first: the donation is a transfer out of your TestBank account.");
              const r = await api.fundDonate(pending.id.toString(), tb.token);
              tb.spent(r.balanceKobo);
              await qc.invalidateQueries();
              return { tx: r.tx, detail: `The sponsor matched ${formatAsset(BigInt(r.matched))} USDC (proof ${(r.proveMs / 1000).toFixed(1)}s).` };
            }}
            explorerTx={(h) => txUrl(NET, h)}
            theme={{ accent: "var(--verified)", surface: "var(--card)", text: "var(--foreground)", muted: "var(--muted-foreground)", radius: "24px" }}
          />
          <p className="mt-2 text-xs text-muted-foreground">TestBank is the fictional bank judges can use. The transfer comes out of your TestBank account (test naira from the faucet), then TestBank sends a real DKIM-signed alert to the school&apos;s inbox; the proof is made from that, never from a screenshot. This widget is <code>@nofakealert/checkout</code>: any Stellar app can embed it.</p>
        </motion.div>
      )}
    </div>
  );
}
