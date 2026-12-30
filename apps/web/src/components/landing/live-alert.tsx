"use client";

import { useEffect, useRef, useState } from "react";
import { BadgeCheck, Loader2, RotateCcw, ShieldX } from "lucide-react";
import DEMO from "@/lib/demo-alert.json";
import { cn } from "@/lib/utils";
import { LiveSeal } from "./seal";

/**
 * A TestBank alert the visitor can edit. After every keystroke the browser checks the bank's
 * signature over the edited email (the same check /verify uses) and the seal follows the result.
 */
type Check = "checking" | "valid" | "broken" | "failed";

const SIGNED = "500,000.00";
const SIGNATURE = /b=([A-Za-z0-9+/=]{40,})/.exec(DEMO.eml)![1]!;
const emlWith = (amount: string) => DEMO.eml.replaceAll(`NGN ${SIGNED}`, `NGN ${amount}`);

export function LiveAlert() {
  const [amount, setAmount] = useState(SIGNED);
  const [check, setCheck] = useState<Check>("checking");
  const [attempt, setAttempt] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let stale = false;
    (async () => {
      try {
        const [{ verifyDkimInBrowser }, pem] = await Promise.all([
          import("@/lib/dkim"),
          fetch("/circuits/testbank-nfa2026.pem").then((r) => { if (!r.ok) throw new Error("key"); return r.text(); }),
        ]);
        const { ok } = await verifyDkimInBrowser(emlWith(amount), pem, "alerts.testbank.nfa");
        if (!stale) setCheck(ok ? "valid" : "broken");
      } catch { if (!stale) setCheck("failed"); }
    })();
    return () => { stale = true; };
  }, [amount, attempt]);

  const restore = () => { setAmount(SIGNED); setAttempt((n) => n + 1); input.current?.focus(); };
  const broken = check === "broken";
  return (
    <div className="relative mx-auto w-full max-w-[620px] lg:max-w-none" data-testid="live-alert">
      <LiveSeal seed={SIGNATURE} broken={broken} className="absolute left-1/2 top-1/2 w-[145%] max-w-none -translate-x-1/2 -translate-y-1/2 min-[480px]:w-[600px] lg:w-[128%] xl:w-[150%]" />
      <div className="relative mx-auto w-full max-w-[400px] overflow-hidden rounded-md bg-[oklch(0.985_0.004_160)] text-[oklch(0.2_0.02_165)] shadow-[0_40px_90px_-30px_rgb(0_0_0/0.65)] ring-1 ring-black/10">
        <dl className="space-y-1 border-b border-black/10 px-5 py-4 text-[13px] sm:px-6">
          <Row k="From">alerts@testbank.nfa</Row>
          <Row k="To">merchant@example.com</Row>
          <Row k="Subject">Credit alert</Row>
        </dl>
        <div className="px-5 pb-6 pt-5 sm:px-6">
          <label htmlFor="alert-amount" className="text-[13px] text-[oklch(0.45_0.02_165)]">Amount received. <span className="font-medium text-[oklch(0.2_0.02_165)]">Try changing it.</span></label>
          <div className={cn("mt-1 flex items-baseline gap-2 border-b-2 border-dashed pb-1 transition-colors focus-within:border-solid", broken ? "border-[oklch(0.52_0.21_25)]" : "border-black/30 focus-within:border-[oklch(0.45_0.13_158)]")}>
            <span className="font-display text-lg font-medium">NGN</span>
            <input ref={input} id="alert-amount" value={amount} inputMode="decimal" autoComplete="off" spellCheck={false} maxLength={14}
              onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ""))}
              className="w-full min-w-0 bg-transparent font-display text-[2.1rem] font-semibold leading-tight tabular tracking-tight outline-none sm:text-[2.5rem]" />
          </div>
          <dl className="mt-4 space-y-1 text-[13px]">
            <Row k="Account">****3456</Row>
            <Row k="Sender">ADA OKAFOR</Row>
            <Row k="Reference">NFA-7F3K2Q</Row>
          </dl>
        </div>
        <div aria-live="polite" className={cn("flex min-h-[92px] items-center gap-3 px-5 py-4 text-white transition-colors duration-300 sm:px-6", broken ? "bg-[oklch(0.46_0.19_25)]" : "bg-[oklch(0.36_0.09_160)]")}>
          {check === "checking" ? <Loader2 className="size-6 shrink-0 animate-spin" /> : check === "valid" ? <BadgeCheck className="size-6 shrink-0" /> : <ShieldX className="size-6 shrink-0" />}
          <div className="min-w-0 flex-1">
            <p className="font-medium leading-snug">{{ checking: "Checking the signature…", valid: "Signature valid", broken: "Signature broken", failed: "The check couldn't load" }[check]}</p>
            <p className="text-[13px] leading-snug text-white/90">{{ checking: "In your browser.", valid: "This is exactly what the bank signed.", broken: "The bank never signed this. No proof can be made.", failed: "Please try again." }[check]}</p>
          </div>
          {(broken || check === "failed") && (
            <button type="button" onClick={restore} className="flex shrink-0 items-center gap-1.5 rounded-md bg-white/15 px-3 py-2 text-[13px] font-medium hover:bg-white/25">
              <RotateCcw className="size-3.5" /> {broken ? "Undo" : "Retry"}
            </button>
          )}
        </div>
      </div>
      <p className="relative mx-auto mt-4 w-fit max-w-[400px] rounded-md bg-background/85 px-3 py-1.5 text-center text-[13px] text-muted-foreground">TestBank is our fictional bank. The signature check is real.</p>
    </div>
  );
}

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return <div className="flex gap-3"><dt className="w-[4.6rem] shrink-0 text-[oklch(0.45_0.02_165)]">{k}</dt><dd className="min-w-0 truncate font-medium">{children}</dd></div>;
}
