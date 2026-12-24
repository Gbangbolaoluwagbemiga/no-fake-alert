"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { motion } from "motion/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, Coins, FileText, Gavel, Hourglass, Loader2, LifeBuoy, Scale, ShieldAlert, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Buffer } from "buffer";
import { formatAsset, formatDuration, shortAddress, type DealView } from "@nofakealert/sdk";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { chain } from "@/lib/chain";
import { api } from "@/lib/api";
import { arbitrationWriter, writer } from "@/lib/actions";
import { useWallet } from "@/lib/wallet";
import { useProver } from "@/hooks/use-prover";
import { NET } from "@/lib/config";
import { cn } from "@/lib/utils";

const DISPUTE_STATE = ["Open", "Payer won", "Merchant won", "Merchant won by default", "Closed (late credit)"] as const;

function useNowSecs() {
  const [n, setN] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => { const t = setInterval(() => setN(Math.floor(Date.now() / 1000)), 1000); return () => clearInterval(t); }, []);
  return n;
}

function useConfig() {
  return useQuery({ queryKey: ["escrow-config"], queryFn: () => chain.config(), staleTime: 60_000 });
}

/** The payer keeps their own debit alert on their device, like their bank email. */
const debitKey = (id: bigint) => `nfa.debit.${id}`;
function savedDebit(id: bigint): { eml: string; sessionId: string } | null {
  if (typeof localStorage === "undefined") return null;
  const raw = localStorage.getItem(debitKey(id));
  return raw ? (JSON.parse(raw) as { eml: string; sessionId: string }) : null;
}

function useRun() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (label: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(label);
    const t = toast.loading(`${label}…`);
    try { await fn(); toast.success(ok, { id: t }); await qc.invalidateQueries(); }
    catch (e) { toast.error((e as Error).message, { id: t }); }
    finally { setBusy(null); }
  };
  return { busy, run };
}

export function ProtectionPanel({ deal }: { deal: DealView }) {
  const w = useWallet();
  const isPayer = !!w.address && w.address === deal.payer;
  const isLocker = !!w.address && w.address === deal.locker;
  if (deal.state === 0) return isPayer ? <PayerProtection deal={deal} /> : null;
  if (deal.state === 1) return <Claimed deal={deal} />;
  if (deal.state === 2) return <Disputed deal={deal} isPayer={isPayer} isLocker={isLocker} />;
  if (deal.state === 5) return <Resolved deal={deal} />;
  return null;
}

function Shell({ icon: Icon, tone, title, children }: { icon: typeof ShieldCheck; tone: "stellar" | "naira" | "forged" | "verified"; title: string; children: React.ReactNode }) {
  return (
    <motion.section initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
      className={cn("rounded-3xl border bg-card/70 p-6", tone === "forged" && "border-forged/30", tone === "stellar" && "border-stellar/30", tone === "naira" && "border-naira/30", tone === "verified" && "border-verified/30")}>
      <p className="mb-1 flex items-center gap-2 font-semibold">
        <Icon className={cn("size-4", tone === "forged" ? "text-forged" : tone === "stellar" ? "text-stellar" : tone === "naira" ? "text-naira" : "text-verified")} /> {title}
      </p>
      {children}
    </motion.section>
  );
}

/* --------- 1. Payer protection: prove the debit --------- */

function PayerProtection({ deal }: { deal: DealView }) {
  // A real bank account: the payer brings their own bank's debit alert (D-042).
  if (deal.recipient.bank_id !== "TESTBANK") return <RealBankClaim deal={deal} />;
  return <TestbankClaim deal={deal} />;
}

/**
 * The payer's own bank's debit alert, proven in this browser. Supported payer banks: Opay
 * (circuit `opay_db`). The merchant's name code is the salt of their name commitment, shared
 * with the bank details: a payment from another bank must match both the account's last 4
 * digits and the account name (T31).
 */
function RealBankClaim({ deal }: { deal: DealView }) {
  const w = useWallet();
  const prover = useProver();
  const { busy, run } = useRun();
  const [eml, setEml] = useState<string | null>(null);
  const [nameCode, setNameCode] = useState("");

  const claim = () => run("Proving your debit and claiming", async () => {
    if (!eml) throw new Error("Choose your bank's debit alert first.");
    if (!/^(0x[0-9a-fA-F]{1,64}|[0-9]{1,78})$/.test(nameCode.trim())) throw new Error("Enter the merchant's name code (they share it with their bank details).");
    const r = await prover.prove(eml, { to: 1n, name: BigInt(nameCode.trim()) }, "debit", "OPAY");
    const inputs: Buffer[] = [];
    for (let i = 0; i < r.publicInputs.length; i += 32) inputs.push(Buffer.from(r.publicInputs.subarray(i, i + 32)));
    await w.submit(await writer().claim_paid({ deal_id: deal.id, circuit_id: "opay_db", proof: Buffer.from(r.proof), public_inputs: inputs }));
  }, "Payment claimed with proof. The default timer is running.");

  return (
    <Shell icon={LifeBuoy} tone="stellar" title="Paid, but nothing released?">
      <p className="mb-4 text-sm text-muted-foreground">
        Prove your bank&apos;s <b>debit</b> alert: it shows you sent exactly this amount to the merchant&apos;s account. Supported for payments from <b>Opay</b>. Download the alert from your email as a <span className="font-mono">.eml</span> file (Gmail: ⋮ → Download message). It is proven in this browser and never uploaded.
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        <Input type="file" accept=".eml,message/rfc822" aria-label="Your bank's debit alert (.eml)" data-testid="real-debit-file"
          onChange={async (e) => { const f = e.target.files?.[0]; setEml(f ? await f.text() : null); }} />
        <Input placeholder="Merchant's name code" value={nameCode} onChange={(e) => setNameCode(e.target.value)} aria-label="Merchant's name code" />
      </div>
      <Button className="mt-2 w-full gap-2" disabled={!!busy || !eml} onClick={claim}>
        {busy?.startsWith("Proving") ? <Loader2 className="animate-spin" /> : <ShieldCheck />} Prove it and claim
      </Button>
      {prover.state.status === "running" && <p className="mt-3 flex items-center gap-2 text-xs text-stellar"><Loader2 className="size-3.5 animate-spin" /> {prover.state.stage}… (in this browser; your email isn&apos;t uploaded)</p>}
      {prover.state.status === "error" && <p className="mt-3 text-xs text-forged">{prover.state.message}</p>}
    </Shell>
  );
}

function TestbankClaim({ deal }: { deal: DealView }) {
  const w = useWallet();
  const prover = useProver();
  const { busy, run } = useRun();
  const [debit, setDebit] = useState(() => savedDebit(deal.id));

  const getDebit = () => run("Asking TestBank for your debit alert", async () => {
    const r = await api.debit(deal.id.toString());
    localStorage.setItem(debitKey(deal.id), JSON.stringify({ eml: r.eml, sessionId: r.sessionId }));
    setDebit({ eml: r.eml, sessionId: r.sessionId });
  }, "Your bank's debit alert arrived (on this device only)");

  const claim = () => run("Proving your debit and claiming", async () => {
    if (!debit) throw new Error("Get your debit alert first.");
    const r = await prover.prove(debit.eml, { to: 1n, name: 0n }, "debit");
    const inputs: Buffer[] = [];
    for (let i = 0; i < r.publicInputs.length; i += 32) inputs.push(Buffer.from(r.publicInputs.subarray(i, i + 32)));
    await w.submit(await writer().claim_paid({ deal_id: deal.id, circuit_id: "tb_debit", proof: Buffer.from(r.proof), public_inputs: inputs }));
  }, "Payment claimed with proof. The default timer is running.");

  return (
    <Shell icon={LifeBuoy} tone="stellar" title="Paid, but nothing released?">
      <p className="mb-4 text-sm text-muted-foreground">
        Prove your bank&apos;s <b>debit</b> alert: it shows you sent exactly this amount to the merchant&apos;s account. If the merchant then does nothing, you can take the USDC by default. A false &ldquo;not received&rdquo; costs them a bond.
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        <Button variant="outline" className="gap-2" disabled={!!busy || !!debit} onClick={getDebit}>
          {busy?.startsWith("Asking") ? <Loader2 className="animate-spin" /> : <FileText />} {debit ? "Debit alert received" : "Get my TestBank debit alert"}
        </Button>
        <Button className="gap-2" disabled={!!busy || !debit} onClick={claim}>
          {busy?.startsWith("Proving") ? <Loader2 className="animate-spin" /> : <ShieldCheck />} Prove it and claim
        </Button>
      </div>
      {prover.state.status === "running" && <p className="mt-3 flex items-center gap-2 text-xs text-stellar"><Loader2 className="size-3.5 animate-spin" /> {prover.state.stage}… (in this browser; your email isn&apos;t uploaded)</p>}
      {prover.state.status === "error" && <p className="mt-3 text-xs text-forged">{prover.state.message}</p>}
      {debit && <p className="mt-3 text-[11px] text-muted-foreground">Session ID {debit.sessionId.slice(0, 6)}…{debit.sessionId.slice(-4)} is kept on this device. Only its hash goes on-chain; reveal it to an arbiter if there&apos;s a dispute.</p>}
    </Shell>
  );
}

/* --------- 2. Paid claimed: timers, default, escalation --------- */

function Claimed({ deal }: { deal: DealView }) {
  const w = useWallet();
  const cfg = useConfig();
  const now = useNowSecs();
  const { busy, run } = useRun();
  const canDefault = useQuery({ queryKey: ["can-default", deal.id.toString()], queryFn: () => chain.canFinalizeDefault(deal.id), refetchInterval: 10_000 });
  if (!cfg.data) return null;
  const teller = deal.protection_mode === 0;
  const claimed = Number(deal.paid_claimed_at);
  const defaultAt = claimed + Number(teller ? cfg.data.window_teller : cfg.data.window_classic);
  const flagBy = claimed + Number(cfg.data.auto_flag_after);
  const escalateAt = claimed + Number(cfg.data.escalate_after);
  const steps = [
    { t: "Debit proven on-chain", d: new Date(claimed * 1000).toLocaleTimeString(), done: true },
    ...(teller ? [{ t: "Merchant's Teller checks for the credit", d: now < flagBy ? `flags in ${formatDuration(flagBy - now)} if no credit arrives` : "window passed", done: now >= flagBy }] : []),
    { t: "Default release to you", d: now < defaultAt ? `possible in ${formatDuration(defaultAt - now)}` : canDefault.data ? "available now" : teller ? "needs proof Teller was live" : "available now", done: !!canDefault.data },
  ];
  return (
    <Shell icon={Hourglass} tone="naira" title="Payment claimed with a debit proof">
      <ol className="mt-3 space-y-2 text-sm">
        {steps.map((s) => (
          <li key={s.t} className="flex items-center gap-3">
            <span className={cn("flex size-5 items-center justify-center rounded-full border", s.done ? "border-verified bg-verified text-primary-foreground" : "border-border")}>{s.done && <BadgeCheck className="size-3" />}</span>
            <span className="flex-1">{s.t}</span><span className="text-xs text-muted-foreground tabular">{s.d}</span>
          </li>
        ))}
      </ol>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button disabled={!canDefault.data || !!busy || !w.address} onClick={() => run("Finalising by default", async () => w.submit(await writer().finalize_default({ deal_id: deal.id })), "Released to the payer by default")}>
          Finalise by default
        </Button>
        {now >= escalateAt && !canDefault.data && (
          <Button variant="outline" disabled={!!busy || !w.address} onClick={() => run("Escalating", async () => w.submit(await writer().escalate_to_arbiter({ deal_id: deal.id })), "Sent to an arbiter")}>
            Escalate to an arbiter
          </Button>
        )}
      </div>
      <p className="mt-3 text-[11px] text-muted-foreground">Testnet timers are short for demos ({formatDuration(Number(cfg.data.window_teller))} default window; mainnet uses hours).</p>
    </Shell>
  );
}

/* --------- 3. Disputed: bond, evidence, arbiter --------- */

function Disputed({ deal, isPayer, isLocker }: { deal: DealView; isPayer: boolean; isLocker: boolean }) {
  const w = useWallet();
  const cfg = useConfig();
  const now = useNowSecs();
  const { busy, run } = useRun();
  const dispute = useQuery({ queryKey: ["dispute", deal.id.toString()], queryFn: () => chain.dispute(deal.id), refetchInterval: 6_000 });
  const ev = useQuery({ queryKey: ["evidence", deal.id.toString()], queryFn: () => api.evidence(deal.id.toString()), refetchInterval: 8_000 });
  const [note, setNote] = useState("");
  const [reveal, setReveal] = useState(true);
  const d = dispute.data;
  if (!d || !cfg.data) return null;
  const bond = (() => { const pct = (deal.amount * BigInt(cfg.data.bond_bps)) / 10_000n; return pct > cfg.data.min_bond ? pct : cfg.data.min_bond; })();
  const saved = savedDebit(deal.id);

  const submitEvidence = () => run("Submitting evidence", async () => {
    const by = isPayer ? "payer" : "locker";
    const { hash } = await api.putEvidence({ dealId: deal.id.toString(), by, note, ...(isPayer && reveal && saved ? { sessionId: saved.sessionId } : {}) });
    await w.submit(await arbitrationWriter().submit_evidence({ deal_id: deal.id, by: w.address!, uri_hash: Buffer.from(hash, "hex") }));
    setNote("");
  }, "Evidence recorded: its hash is on-chain");

  return (
    <Shell icon={Scale} tone="forged" title="In dispute">
      <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
        <Fact k="Why" v={d.payer_bond_required ? "Merchant flagged “not received” (bonded)" : "Escalated: no bonds"} />
        <Fact k="Bond each side" v={d.payer_bond_required ? `${formatAsset(bond)} USDC` : "none"} />
        <Fact k="Payer's bond" v={d.payer_bond_required ? (d.bond_matched ? "matched" : now < Number(d.match_by) ? `match within ${formatDuration(Number(d.match_by) - now)}` : "not matched in time") : "–"} />
        <Fact k="Arbiter" v={d.arbiter ? shortAddress(d.arbiter) : d.payer_bond_required && !d.bond_matched ? "assigned when the bond is matched" : "waiting"} />
      </div>

      {isPayer && d.payer_bond_required && !d.bond_matched && now < Number(d.match_by) && (
        <div className="mt-4 rounded-2xl border border-naira/30 bg-naira/5 p-4 text-sm">
          <p>Match the merchant&apos;s bond to go to an arbiter. If you don&apos;t, the merchant wins by default. The loser&apos;s bond goes to the winner (minus the arbiter&apos;s fee).</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button className="gap-2" disabled={!!busy} onClick={() => run("Matching the bond", async () => w.submit(await writer().match_bond({ deal_id: deal.id })), "Bond matched. An arbiter has been assigned.")}><Coins /> Match {formatAsset(bond)} USDC</Button>
            <Button variant="outline" disabled={!!busy} onClick={() => run("Getting test USDC", async () => api.faucet(w.address!), "25 testnet USDC on its way")}>Need test USDC?</Button>
          </div>
        </div>
      )}

      {(isPayer || isLocker) && (
        <div className="mt-4 space-y-2">
          <p className="text-sm font-medium">Add evidence</p>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder={isPayer ? "e.g. Paid from my GTBank app at 10:02; debit alert attached." : "e.g. No credit on my statement for this amount."} maxLength={1000} />
          {isPayer && saved && (
            <label className="flex items-center justify-between rounded-xl border p-3 text-sm">
              <span>Reveal my transfer&apos;s session ID to the arbiter</span><Switch checked={reveal} onCheckedChange={setReveal} />
            </label>
          )}
          <Button variant="outline" className="gap-2" disabled={!!busy || (!note && !(isPayer && reveal && saved))} onClick={submitEvidence}><FileText /> Submit evidence</Button>
        </div>
      )}

      {!!ev.data?.bundles.length && (
        <div className="mt-4 space-y-2">
          {ev.data.bundles.map((b) => (
            <div key={b.hash} className="rounded-xl border bg-background/50 p-3 text-xs">
              <div className="flex items-center justify-between"><span className="font-medium capitalize">{b.by}</span><span className="font-mono text-muted-foreground">{b.hash.slice(0, 10)}…</span></div>
              {b.body.note && <p className="mt-1 text-muted-foreground">{b.body.note}</p>}
              {b.sessionCheck && <p className={cn("mt-1 font-medium", b.sessionCheck === "match" ? "text-verified" : "text-forged")}>Session ID {b.sessionCheck === "match" ? "matches the debit proof on-chain" : "does NOT match the debit proof"}</p>}
            </div>
          ))}
        </div>
      )}
      <Link href="/arbiter" className="mt-4 inline-flex items-center gap-1.5 text-sm text-stellar hover:underline"><Gavel className="size-4" /> Open the arbiter console</Link>
      <p className="mt-2 text-[11px] text-muted-foreground">A genuine credit proof still settles this instantly: the payer is paid and both bonds are returned (late credit).</p>
    </Shell>
  );
}

function Resolved({ deal }: { deal: DealView }) {
  const dispute = useQuery({ queryKey: ["dispute", deal.id.toString()], queryFn: () => chain.dispute(deal.id) });
  const s = dispute.data?.state;
  return (
    <Shell icon={s === 2 || s === 3 ? ShieldAlert : BadgeCheck} tone={s === 1 || s === 4 ? "verified" : "naira"} title={`Dispute resolved${s !== undefined ? `: ${DISPUTE_STATE[s]}` : ""}`}>
      <p className="mt-2 text-sm text-muted-foreground">
        {s === 1 && "The arbiter ruled for the payer: the USDC and the payer's bond went to the payer, plus the merchant's bond minus the arbiter's fee."}
        {s === 2 && "The arbiter ruled for the merchant: the USDC went back to the merchant's ad, with the payer's bond minus the arbiter's fee."}
        {s === 3 && "The payer didn't match the bond in time, so the merchant won by default."}
        {s === 4 && "A genuine credit proof arrived late: the payer was paid and both bonds were returned."}
      </p>
      <a className="mt-3 inline-block text-xs text-muted-foreground hover:text-foreground" href={`${NET.explorer}/contract/${NET.contracts.arbitration}`} target="_blank" rel="noreferrer">nfa_arbitration on stellar.expert</a>
    </Shell>
  );
}

function Fact({ k, v }: { k: string; v: React.ReactNode }) {
  return <div className="rounded-xl border bg-background/40 p-3"><p className="text-[11px] uppercase tracking-wider text-muted-foreground">{k}</p><p className="mt-0.5 font-medium">{v}</p></div>;
}
