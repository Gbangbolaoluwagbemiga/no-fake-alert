"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, Loader2, Mail, ShieldCheck, ShieldX } from "lucide-react";
import { formatNaira } from "@nofakealert/sdk";
import { Button } from "@/components/ui/button";
import { verifyDkimInBrowser } from "@/lib/dkim";
import { cn } from "@/lib/utils";

const header = (eml: string, name: string) => new RegExp(`^${name}: (.*)$`, "im").exec(eml.split(/\r?\n\r?\n/)[0] ?? "")?.[1]?.trim() ?? "";

/**
 * The email TestBank sent the merchant for a payment: the only thing the payment is judged on.
 * The buyer attaches nothing, so without this the demo looks as if the payment were just asserted.
 * The signature is checked here, in the visitor's browser, not taken from the API's word.
 */
export function BankEmail({ eml, tampered, amountKobo, merchant }: { eml: string; tampered: boolean; amountKobo: bigint; merchant: string }) {
  const [open, setOpen] = useState(false);
  const [raw, setRaw] = useState(false);
  const dkim = useQuery({
    queryKey: ["bank-email-dkim", eml],
    enabled: open,
    staleTime: Infinity,
    queryFn: async () => {
      const r = await fetch("/circuits/testbank-nfa2026.pem");
      if (!r.ok) throw new Error("Couldn't load TestBank's public key.");
      return verifyDkimInBrowser(eml, await r.text(), "alerts.testbank.nfa");
    },
  });

  const download = () => {
    const url = URL.createObjectURL(new Blob([eml], { type: "message/rfc822" }));
    Object.assign(document.createElement("a"), { href: url, download: `testbank-to-merchant${tampered ? "-forged" : ""}.eml` }).click();
    URL.revokeObjectURL(url);
  };

  return (
    <div data-testid={tampered ? "forged-email" : "bank-email"}>
      <p>
        {tampered
          ? <>A scammer sent {merchant} a bank email with one digit of the amount changed. No money moved.</>
          : <>TestBank took {formatNaira(amountKobo)} from your account and emailed its signed alert straight to {merchant}.</>}{" "}
        <button type="button" aria-expanded={open} className="font-medium text-verified underline underline-offset-4" onClick={() => setOpen(!open)}>{open ? "Hide the email" : "See the email"}</button>
      </p>
      {open && (
        <div className="mt-2 rounded-2xl border bg-background/60 p-4">
          <div className="flex items-start gap-3">
            <Mail className="mt-0.5 size-4 shrink-0 text-naira" />
            <div className="min-w-0 break-words">
              <p className="font-medium">{header(eml, "Subject")}</p>
              <p className="mt-1 text-xs text-muted-foreground">From {header(eml, "From")}</p>
              <p className="text-xs text-muted-foreground">To {header(eml, "To")}</p>
              <p className="text-xs text-muted-foreground">{header(eml, "Date")}</p>
            </div>
          </div>
          {dkim.isLoading && <p className="mt-3 flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="size-3.5 animate-spin" /> Checking the signature…</p>}
          {dkim.isError && <p className="mt-3 text-xs text-muted-foreground">{(dkim.error as Error).message}</p>}
          {dkim.data && (
            <p className={cn("mt-3 flex items-start gap-2 rounded-xl p-3 text-xs", dkim.data.ok ? "bg-verified/10" : "bg-forged/10")}>
              {dkim.data.ok ? <ShieldCheck className="size-4 shrink-0 text-verified" /> : <ShieldX className="size-4 shrink-0 text-forged" />}
              <span><strong>{dkim.data.ok ? "TestBank's signature is valid." : "The signature is broken."}</strong> {dkim.data.reason} Checked in your browser.</span>
            </p>
          )}
          {raw && <pre tabIndex={0} role="region" aria-label="Full email source" className="mt-3 max-h-56 overflow-auto rounded-xl bg-secondary p-3 font-mono text-[10.5px] leading-relaxed">{eml}</pre>}
          <div className="mt-2 flex flex-wrap gap-1">
            <Button variant="ghost" size="sm" onClick={() => setRaw(!raw)}>{raw ? "Hide the source" : "Show the source"}</Button>
            <Button variant="ghost" size="sm" onClick={download}><Download className="size-4" /> Download .eml</Button>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">Normally only the merchant sees this email. It&apos;s shown here because TestBank and the merchant are fictional.</p>
        </div>
      )}
    </div>
  );
}
