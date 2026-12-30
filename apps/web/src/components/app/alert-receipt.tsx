"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { LoadError } from "@/components/app/load-error";
import { motion } from "motion/react";
import { AlertTriangle, BadgeCheck, Check, EyeOff, Loader2, ShieldX } from "lucide-react";
import { Buffer } from "buffer";
import { checkReceipt, contractUrl, formatNaira } from "@nofakealert/sdk";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { NET } from "@/lib/config";
import { cn } from "@/lib/utils";

const BANK_NAMES: Record<string, string> = { TESTBANK: "TestBank (fictional)", GTBANK: "GTBank", OPAY: "Opay" };

/**
 * A trader's payment receipt. The API only hands over bytes; this page re-checks them against
 * nfa_verifier, nfa_registry and the nullifier set in the viewer's own browser, every time it
 * opens, so the receipt can't be faked by whoever stores it.
 */
export function AlertReceipt({ id }: { id: string }) {
  const q = useQuery({
    queryKey: ["alert-receipt", id],
    queryFn: async () => {
      const r = await api.receipt(id);
      const check = await checkReceipt({ circuit: r.circuit, proof: Buffer.from(r.proof, "base64"), publicInputs: Buffer.from(r.publicInputs, "base64") }, NET);
      return { r, check, checkedAt: new Date() };
    },
    retry: 1,
    staleTime: Infinity,
  });

  if (q.isLoading)
    return (
      <Wrap>
        <div className="flex items-center gap-3 rounded-3xl border bg-card/70 p-8 text-muted-foreground"><Loader2 className="animate-spin" /> Checking this receipt against Stellar…</div>
      </Wrap>
    );
  if (q.error || !q.data) {
    const why = (q.error as Error | null)?.message;
    return (
      <Wrap>
        {why === "No such receipt." ? (
          <div className="rounded-3xl border border-forged/40 bg-forged/8 p-8">
            <p className="font-semibold text-forged">No such receipt.</p>
            <p className="mt-1 text-sm text-muted-foreground">Check the link you were sent. A receipt link that doesn&apos;t open proves nothing, so don&apos;t release anything.</p>
          </div>
        ) : (
          <LoadError what="this receipt's check" detail="That doesn't mean it's fake, but don't release anything until it has been checked." onRetry={() => void q.refetch()} />
        )}
      </Wrap>
    );
  }

  const { r, check, checkedAt } = q.data;
  if (!check.ok)
    return (
      <Wrap>
        <div className="rounded-3xl border border-forged/40 bg-forged/8 p-8" data-testid="receipt-verdict">
          <p className="flex items-center gap-2 font-display text-2xl font-semibold text-forged"><ShieldX /> Not a valid proof</p>
          <p className="mt-2 text-muted-foreground">{check.reason} Treat the payment as unproven.</p>
        </div>
      </Wrap>
    );

  const f = check.facts;
  const debit = f.kind === "debit";
  const reused = r.sameAlert.length > 1;
  // TestBank is our own fictional bank: this site signs its alerts for anyone, for any amount.
  // Its receipts show the proof system working; they say nothing about real money.
  const demoBank = f.bankId === "TESTBANK";
  const genuine = check.keyRegistered && !demoBank;
  const when = new Date(f.timestamp * 1000);
  return (
    <Wrap>
      <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
        className={cn("rounded-3xl border p-6 sm:p-8", genuine ? "ring-glow border-verified/30 bg-card/80" : "border-naira/40 bg-naira/8")} data-testid="receipt-verdict">
        <p className={cn("flex items-center gap-2 text-sm font-semibold", genuine ? "text-verified" : "text-naira")}>
          {genuine ? <BadgeCheck className="size-4" /> : <AlertTriangle className="size-4" />}
          {demoBank
            ? "Demo receipt (TestBank): not proof of a real payment"
            : genuine ? "Genuine bank alert, proven on Stellar" : "Not proof of payment: the key that signed this isn't registered for that date"}
        </p>
        {demoBank && (
          <p className="mt-2 text-sm text-muted-foreground" data-testid="demo-bank-note">
            TestBank is a fictional bank run by this site, which signs TestBank alerts for anyone, for any amount and name. The proof is real and Stellar checked it, but all it shows is that TestBank signed this email. Never release real money against a TestBank receipt.
          </p>
        )}
        <p className="mt-4 font-display text-4xl font-semibold tabular sm:text-5xl">{formatNaira(f.amountKobo)}</p>
        <p className="mt-1 text-muted-foreground">{debit ? "sent to" : "received into"} {f.showsAccount ? <>account <span className="font-mono text-foreground">****{f.accountLast4}</span></> : <span data-testid="account-hidden">an account at {BANK_NAMES[f.bankId] ?? f.bankId}. This receipt can&apos;t show whose</span>}</p>
        <dl className="mt-6 grid gap-3 text-sm sm:grid-cols-2">
          <Row k="Bank" v={BANK_NAMES[f.bankId] ?? f.bankId} />
          <Row k="Alert type" v={debit ? "Debit (the payer's alert)" : "Credit (the receiver's alert)"} />
          <Row k="Bank's timestamp" v={when.toLocaleString()} />
          {f.reference && <Row k="Reference" v={f.reference} />}
        </dl>
      </motion.div>

      <div className="mt-6 grid gap-6 md:grid-cols-2">
        <div className="rounded-3xl border bg-card/70 p-6">
          <p className="mb-4 font-semibold">Checked in your browser just now</p>
          <ul className="space-y-3 text-sm">
            <Item ok text={<>The zero-knowledge proof was accepted by <a className="underline" href={contractUrl(NET, NET.contracts.verifier)} target="_blank" rel="noreferrer">nfa_verifier</a> on Stellar testnet</>} />
            <Item ok={check.keyRegistered && !demoBank} warn={demoBank} text={demoBank ? "Signed by TestBank's key (in the registry, but TestBank is a demo bank anyone can use)" : check.keyRegistered ? "The key that signed it is the bank's, in the on-chain registry" : "The signing key is not in the registry for this date"} />
            <Item ok={!reused} warn={reused} text={reused ? `${r.sameAlert.length} receipts were made from this same alert. Someone may be showing it to more than one person.` : "This is the only receipt made from this alert"} />
            <Item ok={!check.alertSpent} warn={check.alertSpent} text={check.alertSpent ? "This alert already paid an order or deal on No Fake Alert" : "This alert hasn't paid any order or deal on No Fake Alert"} />
          </ul>
          <p className="mt-4 text-xs text-muted-foreground">Read-only checks at {checkedAt.toLocaleTimeString()}; nothing was spent. Published {new Date(r.createdAt).toLocaleString()}.</p>
        </div>
        <div className="space-y-6">
          <div className="rounded-3xl border bg-card/70 p-6">
            <p className="mb-3 font-semibold">Before you release anything, check</p>
            <ul className="space-y-2 text-sm text-muted-foreground">
              <li>• The amount is exactly what your trade says.</li>
              <li>• {!f.showsAccount ? "Whose account it is: this bank's alerts don't show the last 4 digits, so ask for the account another way." : debit ? "The last 4 digits are your account." : "The last 4 digits are the account you expected the payer to pay into."}</li>
              <li>• The bank&apos;s time is after your trade started.</li>
            </ul>
            <p className="mt-3 text-xs text-muted-foreground">A receipt proves the bank sent this alert. To make sure one alert can only ever pay one order, a platform opens orders on nfa_attest, which spends the alert on-chain.</p>
          </div>
          <div className="rounded-3xl border bg-card/40 p-6">
            <p className="mb-2 flex items-center gap-2 font-semibold text-muted-foreground"><EyeOff className="size-4" /> Never published</p>
            <p className="text-sm text-muted-foreground">The email itself, balances, full account numbers, the inbox address (only a salted hash), other transactions.</p>
          </div>
        </div>
      </div>
      <div className="mt-8 flex flex-wrap gap-3">
        <Button asChild><Link href="/verify">Prove your own alert</Link></Button>
        <Button asChild variant="outline"><Link href="/platforms">For platforms</Link></Button>
      </div>
      <p className="mt-6 text-xs text-muted-foreground">Stellar testnet. TestBank is a fictional bank with a real DKIM key in the on-chain registry, so anyone can try the full flow. GTBank and Zenith (beta) credit alerts and Opay transfer alerts are supported too; other banks get receipts once a real alert of theirs passes the checks in the bank matrix.</p>
    </Wrap>
  );
}

function Wrap({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6 sm:py-14">
      <p className="mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-verified">Payment receipt</p>
      {children}
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return <div className="flex justify-between gap-4 border-b border-border/50 pb-2"><dt className="text-muted-foreground">{k}</dt><dd className="text-right font-medium">{v}</dd></div>;
}

function Item({ ok, warn, text }: { ok: boolean; warn?: boolean; text: React.ReactNode }) {
  return (
    <li className="flex items-start gap-2.5">
      <span className={cn("mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full", ok ? "bg-verified/15 text-verified" : warn ? "bg-naira/15 text-naira" : "bg-forged/15 text-forged")}>
        {ok ? <Check className="size-3" /> : <AlertTriangle className="size-3" />}
      </span>
      <span>{text}</span>
    </li>
  );
}
