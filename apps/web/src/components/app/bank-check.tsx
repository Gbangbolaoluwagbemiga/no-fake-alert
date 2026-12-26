"use client";

import { useState } from "react";
import { Check, Copy, Loader2, SearchCheck, X } from "lucide-react";
import { toast } from "sonner";
import { analyzeEml, keyRecordName, type TemplateReport } from "@nofakealert/template-kit";
import { dkimSignatures, isSharedProviderDomain, parseMessage } from "@nofakealert/prover/browser";
import { Button } from "@/components/ui/button";
import { REPO_URL } from "@/lib/config";
import { cn } from "@/lib/utils";


/**
 * The bank's public DKIM key, from public DNS over HTTPS. Browsers can't query DNS directly, so
 * the resolver learns which signing domain was looked up, and nothing else about the email.
 */
async function publicKey(record: string): Promise<string | null> {
  const r = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(record)}&type=TXT`, { headers: { accept: "application/dns-json" }, signal: AbortSignal.timeout(10_000) });
  if (!r.ok) return null;
  const { Answer = [] } = (await r.json()) as { Answer?: Array<{ type: number; data: string }> };
  const txt = Answer.filter((a) => a.type === 16).map((a) => a.data.replace(/"\s*"/g, "").replace(/^"|"$/g, ""));
  return txt.find((t) => /(?:^|;)\s*p=[^;\s]/.test(t)) ?? null;
}

/** What a person can share so the bank can be added: header facts and yes/no answers only, never a name, amount, account, subject or address. */
export function shareableReport(r: TemplateReport): string {
  const c = r.chosen;
  const yn = (b: boolean) => (b ? "yes" : "no");
  return [
    `Can be added: ${yn(r.supported)}`,
    ...r.signatures.map((s) => `Signature: d=${s.domain} s=${s.selector} ${s.algorithm} ${s.canonicalization} key=${s.keyBits ?? "unknown"} check=${s.headerSignature} body=${s.bodyHash}`),
    `Signed headers: from ${yn(!!c?.covers.from)}, subject ${yn(!!c?.covers.subject)}, date ${yn(!!c?.covers.date)}, to ${yn(!!c?.covers.to)}`,
    `In the subject: amount ${yn(r.subjectHas.amount)}, credit/debit ${yn(r.subjectHas.kind !== null)}`,
    `In the body: amount ${yn(r.bodyHas.amount)}, account digits ${yn(r.bodyHas.account)}, date ${yn(r.bodyHas.date)}`,
    `Proof type: ${r.proofPath}`,
  ].join("\n");
}

/** Lets anyone test an alert from a bank that isn't supported yet: can that bank be added? */
export function BankCheck({ eml }: { eml: string }) {
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<TemplateReport | null>(null);

  const run = async () => {
    setBusy(true);
    try {
      const keys: Record<string, string> = {};
      await Promise.all(dkimSignatures(parseMessage(eml)).filter((s) => !isSharedProviderDomain(s.domain)).map(async (s) => {
        const key = await publicKey(keyRecordName(s)).catch(() => null);
        if (key) keys[keyRecordName(s)] = key;
      }));
      setReport(await analyzeEml(eml, keys));
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };

  if (!report)
    return (
      <div className="space-y-2">
        <Button variant="outline" className="w-full gap-2" onClick={run} disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <SearchCheck />} Check if this bank can be added</Button>
        <p className="text-xs text-muted-foreground">Runs in this browser. It looks up only the signer&apos;s public key in public DNS (through Cloudflare); the email isn&apos;t sent anywhere.</p>
      </div>
    );

  const c = report.chosen;
  const keyFound = !!c && c.headerSignature !== "no key";
  const possible = report.supported && c?.headerSignature === "valid" && c.alignedWithFrom;
  const rows: Array<[boolean, string]> = [
    [!!c && c.alignedWithFrom, c ? `Signed by the sender's own domain (${c.domain})` : "Signed by the sender's own domain, with a date"],
    [c?.headerSignature === "valid", keyFound || !c ? "The signature is intact" : "The signature is intact (its public key couldn't be fetched)"],
    [report.proofPath !== "none", "The amount is in a signed part"],
    [report.binding.toAddress || report.binding.bodyAccount, "It shows who was paid, in a signed part"],
  ];
  const text = shareableReport(report);
  const issue = `${REPO_URL}/issues/new?title=${encodeURIComponent(`Bank check: ${c?.domain ?? report.signatures[0]?.domain ?? "no signature"}`)}&body=${encodeURIComponent(text)}`;
  return (
    <div className="space-y-3 rounded-2xl border p-4" data-testid="bank-check">
      <p className={cn("font-semibold", possible ? "text-verified" : "text-naira")}>{possible ? "This bank can probably be added" : "This alert doesn't pass every check"}</p>
      <ul className="space-y-1.5">
        {rows.map(([ok, t]) => <li key={t} className="flex items-start gap-2">{ok ? <Check className="mt-0.5 size-4 shrink-0 text-verified" /> : <X className="mt-0.5 size-4 shrink-0 text-naira" />}<span>{t}</span></li>)}
      </ul>
      <p className="text-xs text-naira" data-testid="bank-check-warning"><b>This doesn&apos;t say the payment is real.</b> Anyone can sign email from a domain they own. Don&apos;t release anything for this alert.</p>
      <p className="text-xs text-muted-foreground">Want it added? Share this report. It has no name, amount, account number or email address:</p>
      <pre className="overflow-x-auto whitespace-pre-wrap rounded-xl bg-muted/50 p-3 font-mono text-[11px]" data-testid="bank-check-report">{text}</pre>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" className="gap-1.5" onClick={() => { void navigator.clipboard.writeText(text); toast.success("Report copied"); }}><Copy /> Copy report</Button>
        <Button size="sm" variant="outline" asChild className="gap-1.5"><a href={issue} target="_blank" rel="noreferrer">Open a public GitHub issue</a></Button>
      </div>
    </div>
  );
}
