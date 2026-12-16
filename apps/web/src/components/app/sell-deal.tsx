"use client";

import { useEffect, useState } from "react";
import { motion } from "motion/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, ExternalLink, Flag, Hourglass, Inbox, Loader2, ShieldCheck, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Buffer } from "buffer";
import { formatAsset, formatDuration, formatNaira, type DealView } from "@nofakealert/sdk";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { chain } from "@/lib/chain";
import { writer } from "@/lib/actions";
import { sellerProfile } from "@/lib/seller";
import { useWallet } from "@/lib/wallet";
import { useProver } from "@/hooks/use-prover";
import { NET } from "@/lib/config";
import { cn } from "@/lib/utils";

function useNowSecs() {
  const [n, setN] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => { const t = setInterval(() => setN(Math.floor(Date.now() / 1000)), 1000); return () => clearInterval(t); }, []);
  return n;
}

const subjectOf = (eml: string) => /^Subject: (.*)$/m.exec(eml)?.[1] ?? "";

/**
 * A sell deal seen by the seller (the locker): they locked USDC, the merchant pays naira to
 * their account. The seller releases when the money lands: by hand, or by proving their own
 * credit alert. If the merchant proves a debit and the seller does nothing for the Classic
 * window, the merchant can finalize; if the seller flags, both sides post bonds and an
 * arbiter rules.
 */
export function SellDeal({ deal, isDesk }: { deal: DealView; isDesk: boolean }) {
  const w = useWallet();
  const qc = useQueryClient();
  const now = useNowSecs();
  const prover = useProver();
  const [busy, setBusy] = useState<string | null>(null);
  const isSeller = !!w.address && w.address === deal.locker;
  const id = deal.id.toString();
  const open = deal.state <= 1;
  const job = useQuery({ queryKey: ["sell-job", id], queryFn: () => api.sellJob(id), enabled: isDesk, refetchInterval: open ? 2_000 : false });
  const cfg = useQuery({ queryKey: ["escrow-config"], queryFn: () => chain.config(), staleTime: 60_000 });

  // Ask the desk to pay right away instead of at its next poll.
  useEffect(() => { if (isDesk && deal.state === 0) void api.sellNudge(id).catch(() => undefined); }, [isDesk, deal.state, id]);

  const run = async (label: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(label);
    const t = toast.loading(`${label}…`);
    try { await fn(); toast.success(ok, { id: t }); await qc.invalidateQueries(); }
    catch (e) { toast.error((e as Error).message, { id: t }); }
    finally { setBusy(null); }
  };

  const release = () => run("Releasing your USDC", async () => w.submit(await writer().release_manual({ deal_id: deal.id })), "Released. The merchant has the USDC.");
  const flag = () => run("Flagging: naira not received", async () => w.submit(await writer().flag_not_received({ deal_id: deal.id, caller: w.address! })), "Flagged. The merchant must match your bond, then an arbiter rules.");
  const proveAndRelease = () => run("Proving your credit alert", async () => {
    const eml = job.data?.creditEml;
    if (!eml) throw new Error("No credit alert in your inbox yet.");
    const p = sellerProfile(w.address!);
    const r = await prover.prove(eml, { to: BigInt(p.toSalt), name: 0n }, "credit");
    const inputs: Buffer[] = [];
    for (let i = 0; i < r.publicInputs.length; i += 32) inputs.push(Buffer.from(r.publicInputs.subarray(i, i + 32)));
    await w.submit(await writer().release_with_proof({ deal_id: deal.id, circuit_id: NET.circuits.testbankCredit, proof: Buffer.from(r.proof), public_inputs: inputs }));
  }, "Your own bank alert released the USDC, proven on-chain.");

  const claimed = Number(deal.paid_claimed_at);
  const defaultAt = cfg.data ? claimed + Number(cfg.data.window_classic) : null;
  const bond = cfg.data ? (() => { const pct = (deal.amount * BigInt(cfg.data.bond_bps)) / 10_000n; return pct > cfg.data.min_bond ? pct : cfg.data.min_bond; })() : null;
  const eml = job.data?.creditEml ?? null;
  const last4 = String(deal.recipient.last4).padStart(4, "0");

  return (
    <div className="space-y-6">
      <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
        className="relative overflow-hidden rounded-3xl border border-naira/25 bg-card/80 p-6 sm:p-8">
        <div className="absolute -right-24 -top-24 size-72 rounded-full bg-naira/10 blur-3xl" />
        <div className="relative">
          <p className="text-sm text-muted-foreground">{deal.state === 3 ? "You sold" : "You're selling"}</p>
          <p className="font-display text-4xl font-semibold tabular sm:text-5xl">{formatAsset(deal.amount)} <span className="text-verified">USDC</span></p>
          <p className="mt-2 text-sm text-muted-foreground">
            for exactly <span className="font-semibold text-naira">{formatNaira(deal.naira_kobo)}</span>, paid to your account <span className="font-mono">****{last4}</span>.
            Your USDC stays in the escrow until you release it, or the merchant proves payment and you don&apos;t object in time.
          </p>
        </div>
      </motion.div>

      {isDesk && (
        <section className="rounded-3xl border bg-card/70 p-6">
          <p className="flex items-center gap-2 font-semibold"><Sparkles className="size-4 text-naira" /> The desk is paying you</p>
          <ol className="mt-3 space-y-2 text-sm">
            {(job.data?.steps ?? []).map((s) => (
              <li key={s.at + s.text} className="flex items-start gap-3">
                <BadgeCheck className={cn("mt-0.5 size-4 shrink-0", job.data?.outcome === "failed" && s === job.data.steps.at(-1) ? "text-forged" : "text-verified")} />
                <span className="flex-1">{s.text}</span>
                {s.tx && <a className="text-xs text-muted-foreground hover:text-foreground" href={`${NET.explorer}/tx/${s.tx}`} target="_blank" rel="noreferrer"><ExternalLink className="size-3.5" /></a>}
              </li>
            ))}
            {deal.state === 0 && job.data?.outcome !== "failed" && (
              <li className="flex items-center gap-3 text-muted-foreground"><Loader2 className="size-4 animate-spin" /> {job.data?.steps.length ? "Proving the debit…" : "Waiting for the desk to send naira…"}</li>
            )}
          </ol>
        </section>
      )}

      {isSeller && eml && (
        <section className="rounded-3xl border border-verified/30 bg-card/70 p-6">
          <p className="flex items-center gap-2 font-semibold"><Inbox className="size-4 text-verified" /> Your TestBank inbox</p>
          <p className="mt-2 rounded-xl border bg-background/60 p-3 font-mono text-xs">{subjectOf(eml)}</p>
          <p className="mt-2 text-xs text-muted-foreground">A DKIM-signed alert to <span className="font-mono">{sellerProfile(w.address!).inbox}</span>. Check the amount, then release. You can also prove it, so the release itself is backed by your bank&apos;s signature.</p>
        </section>
      )}

      {isSeller && open && (
        <section className="rounded-3xl border bg-card/70 p-6">
          <p className="flex items-center gap-2 font-semibold"><ShieldCheck className="size-4 text-verified" /> {deal.state === 1 ? "The merchant proved they paid" : "When the naira lands"}</p>
          {deal.state === 1 && defaultAt !== null && (
            <p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
              <Hourglass className="size-4 text-naira" />
              A debit proof to ****{last4} is on-chain. {now < defaultAt ? `If you do nothing, the merchant can take the USDC in ${formatDuration(defaultAt - now)}.` : "The window has passed: the merchant can finalize now."}
            </p>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button className="gap-2" disabled={!!busy} onClick={release}>{busy?.startsWith("Releasing") ? <Loader2 className="animate-spin" /> : <BadgeCheck />} I got the naira: release</Button>
            {eml && <Button variant="outline" className="gap-2" disabled={!!busy} onClick={proveAndRelease}>{busy?.startsWith("Proving") ? <Loader2 className="animate-spin" /> : <ShieldCheck />} Prove my alert and release</Button>}
            {deal.state === 1 && (
              <Button variant="outline" className="gap-2 border-forged/40 text-forged hover:bg-forged/10 hover:text-forged" disabled={!!busy || (defaultAt !== null && now >= defaultAt)} onClick={flag}>
                <Flag /> Not received{bond !== null ? ` (bond ${formatAsset(bond)} USDC)` : ""}
              </Button>
            )}
          </div>
          {prover.state.status === "running" && <p className="mt-3 text-xs text-muted-foreground">Proving in your browser ({prover.state.stage}). Your email never leaves this device.</p>}
          <p className="mt-3 text-[11px] text-muted-foreground">Flagging costs a bond you get back if you&apos;re right. A false flag loses it to the merchant.</p>
        </section>
      )}
    </div>
  );
}
