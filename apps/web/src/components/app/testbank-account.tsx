"use client";

import { useState } from "react";
import { Droplets, Loader2, Wallet } from "lucide-react";
import { toast } from "sonner";
import { formatNaira } from "@nofakealert/sdk";
import { Button } from "@/components/ui/button";
import type { TestbankAccountHandle } from "@/hooks/use-testbank-account";
import { cn } from "@/lib/utils";

/**
 * The buyer's TestBank account: test naira from a faucet, spent by every real transfer.
 * A payment the balance can't cover is refused before any alert is signed.
 */
export function TestbankAccount({ tb, needKobo, className }: { tb: TestbankAccountHandle; needKobo?: bigint; className?: string }) {
  const [busy, setBusy] = useState(false);
  const a = tb.account;
  const balance = a ? BigInt(a.balanceKobo) : 0n;
  const short = needKobo !== undefined && balance < needKobo;
  const topUp = async () => {
    setBusy(true);
    try {
      const n = await tb.faucet();
      toast.success(`TestBank account ${n.number}: balance ${formatNaira(BigInt(n.balanceKobo))}`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div data-testid="testbank-account" className={cn("rounded-2xl border bg-background/60 p-4", className)}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Wallet className="size-5 text-naira" />
          <div>
            <p className="text-sm font-medium">{a ? <>Your TestBank account <span className="font-mono">{a.number}</span></> : "You need a TestBank account to send naira"}</p>
            <p className="text-xs text-muted-foreground">
              {a ? <>Balance <span data-testid="testbank-balance" className="font-mono text-foreground">{formatNaira(balance)}</span> test naira</> : tb.loading ? "Loading…" : "Free test naira, no real money. The faucet opens one for you."}
            </p>
          </div>
        </div>
        <Button size="sm" variant={short || !a ? "default" : "outline"} className="gap-1.5" disabled={busy} onClick={topUp}>
          {busy ? <Loader2 className="animate-spin" /> : <Droplets />} Get ₦200,000 test naira
        </Button>
      </div>
      {short && a && <p className="mt-2 text-xs text-forged">Not enough to send {formatNaira(needKobo!)}. Top up first.</p>}
      {a && a.txs.length > 0 && (
        <ul className="mt-3 space-y-1 border-t pt-2 text-xs text-muted-foreground">
          {a.txs.slice(0, 3).map((t) => (
            <li key={`${t.at}-${t.memo}`} className="flex justify-between gap-3">
              <span className="truncate">{t.memo}</span>
              <span className={cn("shrink-0 font-mono", t.kind === "faucet" ? "text-verified" : "text-foreground")}>
                {t.kind === "faucet" ? "+" : "−"}{formatNaira(BigInt(t.amountKobo.replace("-", "")))}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
