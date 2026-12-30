"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import { ArrowRight, BadgeCheck, Check, Copy, Cpu, EyeOff, FileUp, Loader2, Mail, MailWarning, Share2, ShieldCheck, ShieldX, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Buffer } from "buffer";
import { checkReceipt, formatNaira, type ReceiptCheck } from "@nofakealert/sdk";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { keyRecordName } from "@nofakealert/template-kit";
import { dkimSignatures, identifyAlert, keyLimbs, modulusFromKey, parseMessage } from "@nofakealert/prover/browser";
import { verifyDkimInBrowser } from "@/lib/dkim";
import { useProver } from "@/hooks/use-prover";
import type { ProverBank } from "@/workers/prove.worker";
import { BankCheck } from "@/components/app/bank-check";
import { BANKS_TO_TEST, BETA_BANKS, BETA_BANK_NAMES } from "@/lib/banks";
import { dkimKeyFromDns } from "@/lib/dkim-dns";
import { NET, SITE_URL } from "@/lib/config";
import { cn } from "@/lib/utils";

/**
 * Banks whose alerts can be proven today: the signing domain (DKIM d=), its public key and the
 * registered circuits. Real Nigerian banks join once their alert format is checked (Gate 0) and
 * their key is in nfa_registry.
 */
const BANKS: Record<string, { id: ProverBank; name: string; /** Missing for beta banks: read from DNS. */ pem?: string; beta?: boolean; circuits: { credit?: string; debit?: string }; note?: string }> = {
  "alerts.testbank.nfa": { id: "TESTBANK", name: "TestBank (fictional demo bank)", pem: "/circuits/testbank-nfa2026.pem", circuits: { credit: NET.circuits.testbankCredit, debit: NET.circuits.testbankDebit } },
  // Real bank. Its key is GTBank's own (public DNS, RSA-1024) and is in nfa_registry. Credit alerts
  // only; the proof covers the signed HTML body, so it takes longer than TestBank's header proof.
  "gtbank.com": { id: "GTBANK", name: "GTBank", pem: "/circuits/gtbank-mail4.pem", circuits: { credit: NET.circuits.gtbankCredit }, note: "GTBank proofs cover the email body, so they take longer: about 15–40 s on a laptop, longer on a phone." },
  // Real bank, sent transfers only (Opay's "Transfer Successful" email). Its own RSA-2048 key is in
  // nfa_registry; the email service's second signature on the same alert is never used (T27).
  "opay-nigeria.com": { id: "OPAY", name: "Opay", pem: "/circuits/opay-nc2048.pem", circuits: { debit: NET.circuits.opayDebit }, note: "Opay proofs cover the email body, so they take longer: about 15–40 s on a laptop, longer on a phone." },
  // Real bank, checked against one real credit alert so far. Its own RSA-2048 key is in nfa_registry.
  "zenithbank.com": { id: "ZENITH", name: "Zenith Bank", pem: "/circuits/zenith-selector1.pem", circuits: { credit: NET.circuits.zenithCredit }, note: "Zenith is in beta: checked against one real alert so far. Its proofs cover the email body, so they take about 15–40 s on a laptop, longer on a phone." },
  // Beta: which key signs their alerts isn't confirmed, so the circuit id depends on the key found.
  ...Object.fromEntries(Object.entries(BETA_BANKS).map(([domain, b]) => [domain, { id: b.id, name: b.name, beta: true, circuits: { credit: NET.betaCircuits[b.id][2048] } }])),
};
const DOMAINS = Object.keys(BANKS);
const SUPPORTED = "TestBank (demo), GTBank and Zenith (beta) credit alerts (money received) and Opay transfer alerts (money sent)";

const STAGES = [
  { k: "loading", t: "Loading the circuit" },
  { k: "parsing", t: "Reading the email" },
  { k: "witness", t: "Solving the circuit" },
  { k: "proving", t: "Making the proof" },
] as const;

const salt = () => BigInt("0x" + Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) => x.toString(16).padStart(2, "0")).join(""));

export function VerifyView() {
  const [eml, setEml] = useState<string | null>(null);
  /** True when this site's demo bank wrote the loaded alert, so step 2 can say so. */
  const [isDemo, setIsDemo] = useState(false);
  const [paste, setPaste] = useState("");
  const [dkim, setDkim] = useState<null | { ok: boolean; reason: string }>(null);
  const [making, setMaking] = useState(false);
  const [demo, setDemo] = useState({ kind: "debit" as "credit" | "debit", amount: "50013.00", mine: "1234", otherLast4: "3456", otherName: "ADA OKAFOR", tamper: false });
  const prover = useProver();
  const [publishing, setPublishing] = useState(false);
  const [receipt, setReceipt] = useState<null | { id: string; sameAlert: string[] }>(null);
  /** Beta banks: the signer's public key from DNS ("missing" if it couldn't be fetched) and what Stellar said about the proof. */
  const [betaKey, setBetaKey] = useState<string | null>(null);
  const [keyMissing, setKeyMissing] = useState(false);
  const [stellar, setStellar] = useState<ReceiptCheck | null>(null);
  const loads = useRef(0);

  const info = useMemo(() => (eml ? identifyAlert(eml, DOMAINS) : null), [eml]);
  const bank = info?.domain ? BANKS[info.domain] : undefined;

  const load = async (text: string, fromDemoBank = false) => {
    setEml(text); setIsDemo(fromDemoBank); setDkim(null); setReceipt(null); setBetaKey(null); setKeyMissing(false); setStellar(null); prover.reset();
    const mine = ++loads.current; // a slow key lookup must not land on an alert loaded after it
    const i = identifyAlert(text, DOMAINS);
    const b = i.domain ? BANKS[i.domain] : undefined;
    if (!b) return;
    let key: string | null;
    if (b.pem) key = await (await fetch(b.pem)).text();
    else {
      const sig = dkimSignatures(parseMessage(text)).find((x) => x.domain === i.domain)!;
      key = await dkimKeyFromDns(keyRecordName(sig)).catch(() => null);
    }
    if (mine !== loads.current) return;
    if (!key) return setKeyMissing(true);
    const verdict = await verifyDkimInBrowser(text, key, i.domain!);
    if (mine !== loads.current) return;
    if (b.beta) setBetaKey(key);
    setDkim(verdict);
  };

  const makeDemo = async () => {
    setMaking(true);
    try {
      const kobo = BigInt(Math.round(Number(demo.amount.replace(/,/g, "")) * 100)).toString();
      const r = await api.alert(
        demo.kind === "debit"
          ? { kind: "debit", to: "you@example.com", amountKobo: kobo, last4: demo.mine, senderName: "YOU", recipientLast4: demo.otherLast4, recipientName: demo.otherName.toUpperCase(), narration: "P2P order 8812", tamper: demo.tamper }
          : { kind: "credit", to: "you@example.com", amountKobo: kobo, last4: demo.mine, senderName: demo.otherName.toUpperCase(), narration: "P2P order 8812", tamper: demo.tamper },
      );
      await load(r.eml, true);
    } catch (e) { toast.error((e as Error).message); } finally { setMaking(false); }
  };

  const readFile = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 2_000_000) return toast.error("That file is too big to be a bank alert email.");
    await load(await f.text());
  };

  const prove = async () => {
    if (!eml || !info?.kind) return;
    setReceipt(null); setStellar(null);
    try { await prover.prove(eml, { to: salt(), name: salt() }, info.kind, bank?.id ?? "TESTBANK", betaKey ?? undefined); } catch { /* the state shows it */ }
  };

  const publish = async () => {
    if (prover.state.status !== "done" || !bank || !info?.kind) return;
    setPublishing(true);
    try {
      const { proof, publicInputs } = prover.state.result;
      const circuit = bank.circuits[info.kind];
      if (!circuit) return;
      const r = await api.publishReceipt({ circuit, proof: Buffer.from(proof).toString("base64"), publicInputs: Buffer.from(publicInputs).toString("base64") });
      setReceipt(r);
    } catch (e) { toast.error((e as Error).message); } finally { setPublishing(false); }
  };

  /** Beta proofs: Stellar checks them (read-only), but they get no shareable receipt (the API refuses unregistered keys). */
  const checkOnStellar = async () => {
    if (prover.state.status !== "done" || !betaKey || bank?.id !== "ACCESS") return;
    setPublishing(true);
    try {
      const { proof, publicInputs } = prover.state.result;
      setStellar(await checkReceipt({ circuit: NET.betaCircuits[bank.id][keyLimbs(modulusFromKey(betaKey)).bits], proof, publicInputs }, NET));
    } catch (e) { toast.error((e as Error).message); } finally { setPublishing(false); }
  };

  const s = prover.state;
  const link = receipt ? `${typeof window === "undefined" ? SITE_URL : window.location.origin}/r/${receipt.id}` : "";
  const elapsed = useElapsed(s.status === "running" ? s.startedAt : null);
  const unsupported = !!eml && !bank;
  const kindUnsupported = !!bank && (!info?.kind || !bank.circuits[info.kind]);
  const canProve = !!eml && !!bank && dkim?.ok === true && !!info?.kind && !kindUnsupported;

  return (
    <div className="relative">
      <div className="absolute inset-x-0 top-0 -z-10 h-96" style={{ background: "radial-gradient(50% 60% at 30% 0%, color-mix(in oklch, var(--verified) 16%, transparent), transparent 70%)" }} />
      <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-14">
        <div className="max-w-3xl">
          <p className="mb-3 text-xs font-semibold uppercase tracking-[0.2em] text-verified">For traders on any platform</p>
          <h1 className="font-display text-4xl font-semibold sm:text-5xl">Prove your bank alert is real. <span className="text-gradient">Share one link.</span></h1>
          <p className="mt-3 text-muted-foreground sm:text-lg">
            Paid someone, or got paid, on any P2P platform? Load the bank&apos;s alert email. Your browser checks the bank&apos;s signature and turns it into a zero-knowledge proof. You share a receipt link, and the other side checks it against Stellar themselves. No screenshots.
          </p>
          <p className="mt-3 flex items-center gap-2 text-sm text-muted-foreground"><EyeOff className="size-4 text-verified" /> The email never leaves this device. Only the proof is published.</p>
        </div>

        <div className="mt-10 grid gap-6 *:min-w-0 lg:grid-cols-[0.95fr_1.05fr]">
          {/* 1. The alert */}
          <div className="h-fit rounded-3xl border bg-card/80 p-6">
            <p className="mb-4 flex items-center gap-2 font-semibold"><Mail className="size-4 text-verified" /> 1 · Your bank alert</p>
            <Tabs defaultValue="demo">
              <TabsList className="w-full">
                <TabsTrigger value="demo" className="flex-1">Try with TestBank</TabsTrigger>
                <TabsTrigger value="upload" className="flex-1">Use my email</TabsTrigger>
              </TabsList>
              <TabsContent value="demo" className="mt-4 space-y-4">
                <p className="rounded-2xl border border-naira/30 bg-naira/8 p-3 text-xs text-muted-foreground" data-testid="testbank-explainer"><span className="font-semibold text-naira">Demo bank.</span> TestBank is fictional and run by this site: it signs an alert for whatever amount and name you type, with a real DKIM key that&apos;s in the on-chain registry. So the signature check and the proof are real, but the payment isn&apos;t. Its receipts are marked as demo. Real banks are added only after their alerts pass our checks: GTBank and Zenith credit alerts and Opay transfer alerts are supported (choose &quot;Use my email&quot; above to load your own).</p>
                <div className="grid grid-cols-2 gap-2">
                  {(["debit", "credit"] as const).map((k) => (
                    <button key={k} type="button" onClick={() => setDemo({ ...demo, kind: k })}
                      className={cn("rounded-2xl border p-3 text-left text-sm transition-colors", demo.kind === k ? "border-verified/50 bg-verified/10" : "hover:bg-muted/50")}>
                      <p className="font-medium">{k === "debit" ? "I paid" : "I got paid"}</p>
                      <p className="text-xs text-muted-foreground">{k === "debit" ? "prove a debit alert" : "prove a credit alert"}</p>
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Amount (₦)" v={demo.amount} on={(v) => setDemo({ ...demo, amount: v })} />
                  <Field label="My account, last 4" v={demo.mine} on={(v) => setDemo({ ...demo, mine: v.replace(/\D/g, "").slice(0, 4) })} />
                  <Field label={demo.kind === "debit" ? "Paid to (name)" : "Paid by (name)"} v={demo.otherName} on={(v) => setDemo({ ...demo, otherName: v.toUpperCase() })} />
                  {demo.kind === "debit" && <Field label="Their account, last 4" v={demo.otherLast4} on={(v) => setDemo({ ...demo, otherLast4: v.replace(/\D/g, "").slice(0, 4) })} />}
                </div>
                <label className="flex items-center justify-between rounded-2xl border border-forged/30 bg-forged/5 p-3 text-sm">
                  <span className="flex items-center gap-2"><MailWarning className="size-4 text-forged" /> Fake it: edit one digit after signing</span>
                  <Switch checked={demo.tamper} onCheckedChange={(v) => setDemo({ ...demo, tamper: v })} />
                </label>
                <Button className="h-auto min-h-9 w-full gap-2 whitespace-normal py-2" onClick={makeDemo} disabled={making}>{making ? <Loader2 className="animate-spin" /> : <Mail />} Create a demo alert (no upload needed)</Button>
              </TabsContent>
              <TabsContent value="upload" className="mt-4 space-y-3">
                <label className="flex cursor-pointer flex-col items-center gap-2 rounded-2xl border border-dashed p-6 text-center text-sm text-muted-foreground hover:bg-muted/40">
                  <FileUp className="size-6" /> Choose the alert as an .eml file
                  <span className="text-xs">Gmail: open the alert, ⋮ → Download message</span>
                  <input type="file" accept=".eml,message/rfc822" className="sr-only" onChange={(e) => void readFile(e.target.files?.[0])} />
                </label>
                <Textarea value={paste} onChange={(e) => setPaste(e.target.value)} rows={4} placeholder="…or paste it from Gmail: ⋮ → Show original → Copy to clipboard" className="font-mono text-xs" />
                <Button variant="outline" className="w-full" disabled={!paste.trim()} onClick={() => void load(paste)}>Check pasted email</Button>
                <p className="text-xs text-muted-foreground">Read in this browser only. Supported now: {SUPPORTED}. </p>
                <p className="text-xs text-muted-foreground" data-testid="beta-banks"><b className="text-foreground">Beta:</b> {BETA_BANK_NAMES.join(" and ")} credit alerts. You can make a proof and check it on Stellar, but it can&apos;t pay an order yet.</p>
                <p className="text-xs text-muted-foreground" data-testid="banks-to-test"><b className="text-foreground">Open for testing:</b> {BANKS_TO_TEST.join(", ")}, or any other bank. Load an alert to see whether that bank can be added. Its payments can&apos;t be proven until it is.</p>
              </TabsContent>
            </Tabs>
          </div>

          <div className="space-y-6">
            {/* 2. Signature */}
            <div className="rounded-3xl border bg-card/80 p-6">
              <p className="flex items-center gap-2 font-semibold"><ShieldCheck className="size-4 text-verified" /> 2 · Is it really from the bank?</p>
              {!eml && <p className="mt-3 text-sm text-muted-foreground">Load an alert and its bank signature (DKIM) is checked here, in your browser.</p>}
              {eml && info && (
                <div className="mt-4 space-y-3 text-sm">
                  {isDemo && <p className="text-xs text-naira" data-testid="demo-alert-note">Our demo bank just wrote and signed this email for you from the details you typed. No money moved. The checks below are real.</p>}
                  <div className="rounded-2xl border bg-background/50 p-4">
                    <p className="font-medium">{info.subject || "(no subject)"}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{info.from} · {info.date}</p>
                    <p className="mt-1 font-mono text-xs text-muted-foreground">signed by {info.domain ?? "nobody (no DKIM signature)"}</p>
                  </div>
                  {unsupported && (
                    <p className="rounded-2xl border border-naira/40 bg-naira/8 p-4 text-naira">
                      {info.domain ? `Alerts signed by ${info.domain} can't be proven yet.` : "This email has no bank signature, so it proves nothing."} Supported now: {SUPPORTED}.
                    </p>
                  )}
                  {bank?.beta && (
                    <p className="rounded-2xl border border-naira/40 bg-naira/8 p-4 text-xs text-muted-foreground" data-testid="beta-note">
                      <b className="text-naira">{bank.name} is in beta.</b> We built this from published examples of its alerts, not from a real one, so yours may not match. No {bank.name} key is registered on-chain, so a proof can&apos;t pay an order. If you have a real alert, the report below is what we need to finish it.
                    </p>
                  )}
                  {keyMissing && <p className="rounded-2xl border border-naira/40 bg-naira/8 p-4 text-naira" data-testid="key-missing">We couldn&apos;t find the key that signed this in {info.domain}&apos;s public DNS, so we can&apos;t tell whether the alert is real. Don&apos;t release anything for it.</p>}
                  {(unsupported || bank?.beta) && info.domain && <BankCheck key={eml} eml={eml} />}
                  <AnimatePresence>
                    {dkim && (
                      <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} data-testid="dkim-verdict"
                        className={cn("flex items-start gap-3 rounded-2xl border p-4", dkim.ok ? "border-verified/30 bg-verified/8" : "border-forged/40 bg-forged/8")}>
                        {dkim.ok ? <ShieldCheck className="mt-0.5 size-5 shrink-0 text-verified" /> : <ShieldX className="mt-0.5 size-5 shrink-0 text-forged" />}
                        <div>
                          <p className={cn("font-semibold", dkim.ok ? "text-verified" : "text-forged")}>{dkim.ok ? (bank?.beta ? `Signature matches a key published by ${info.domain}` : `Signed by ${bank?.name}`) : "FORGED: the bank's signature is broken"}</p>
                          <p className="text-muted-foreground">{dkim.ok ? "Nothing in the signed parts was changed." : "Something was edited after the bank signed it. Don't release anything for this alert."}</p>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              )}
            </div>

            {/* 3. Prove + publish */}
            <div className="rounded-3xl border bg-card/80 p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="flex items-center gap-2 font-semibold"><Cpu className="size-4 text-verified" /> 3 · Prove it and share a receipt</p>
                <Button className="gap-2" disabled={!canProve || s.status === "running"} onClick={prove}>
                  {s.status === "running" ? <Loader2 className="animate-spin" /> : <Sparkles />} Make the proof
                </Button>
              </div>
              <p className="mt-2 text-sm text-muted-foreground">Runs in this browser (tens of seconds on a laptop, longer on a phone).{bank?.note ? ` ${bank.note}` : ""}</p>
              {kindUnsupported && <p className="mt-2 text-sm text-naira" data-testid="kind-unsupported">{info?.kind ? `${bank?.name} ${info.kind} alerts` : `This kind of ${bank?.name} email`} can&apos;t be proven yet: only {bank?.name} {bank?.circuits.credit ? "credit alerts (money received)" : "transfer alerts (money sent)"} are supported so far.</p>}

              {s.status !== "idle" && (
                <div className="mt-5 space-y-2">
                  {STAGES.map((st, i) => {
                    const idx = s.status === "running" ? STAGES.findIndex((x) => x.k === s.stage) : s.status === "done" ? 99 : -1;
                    const p = i < idx ? "done" : i === idx ? "active" : "idle";
                    return (
                      <div key={st.k} className="flex items-center gap-3 text-sm">
                        <span className={cn("flex size-6 items-center justify-center rounded-full border", p === "done" && "border-verified bg-verified text-primary-foreground", p === "active" && "border-verified text-verified")}>
                          {p === "active" ? <Loader2 className="size-3.5 animate-spin" /> : p === "done" ? <Check className="size-3.5" /> : <span className="size-1.5 rounded-full bg-muted-foreground/50" />}
                        </span>
                        <span className={cn(p === "idle" && "text-muted-foreground")}>{st.t}</span>
                        {p === "active" && <span className="ml-auto font-mono text-xs tabular text-muted-foreground">{(elapsed / 1000).toFixed(1)}s</span>}
                      </div>
                    );
                  })}
                </div>
              )}
              {s.status === "error" && <p className="mt-4 rounded-2xl border border-forged/40 bg-forged/8 p-4 text-sm text-forged">{s.message}</p>}

              {s.status === "done" && bank?.beta && (
                <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="mt-5 space-y-3">
                  <p className="text-sm">Proof ready in {(s.totalMs / 1000).toFixed(1)}s: a credit of <span className="font-semibold">{formatNaira(BigInt(s.result.outputs.amountKobo ?? 0))}</span>.</p>
                  {!stellar && <Button className="w-full gap-2" onClick={checkOnStellar} disabled={publishing}>{publishing ? <Loader2 className="animate-spin" /> : <ShieldCheck />} Check it on Stellar</Button>}
                  {stellar && (
                    <div className="space-y-1.5 rounded-2xl border border-naira/40 bg-naira/8 p-4 text-sm" data-testid="beta-result">
                      <p className={cn("font-semibold", stellar.ok ? "text-verified" : "text-forged")}>{stellar.ok ? "Stellar's verifier accepted the proof" : stellar.reason}</p>
                      {stellar.ok && !stellar.keyRegistered && <p className="text-naira">Not proof of payment yet: the key that signed this alert isn&apos;t in the on-chain registry. Don&apos;t release anything for it.</p>}
                    </div>
                  )}
                  <p className="text-xs text-muted-foreground">Read-only: nothing is published or spent. Beta proofs don&apos;t get a receipt to share.</p>
                </motion.div>
              )}

              {s.status === "done" && !bank?.beta && !receipt && (
                <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="mt-5 space-y-3">
                  <p className="text-sm">
                    Proof ready in {(s.totalMs / 1000).toFixed(1)}s: {info?.kind === "debit" ? "a debit" : "a credit"} of{" "}
                    <span className="font-semibold">{formatNaira(BigInt(s.result.outputs.amountKobo ?? 0))}</span>.
                  </p>
                  <Button className="w-full gap-2" onClick={publish} disabled={publishing}>{publishing ? <Loader2 className="animate-spin" /> : <Share2 />} Publish the receipt</Button>
                  <p className="text-xs text-muted-foreground">Publishes the proof and its public outputs only. It is checked against Stellar before it is stored.</p>
                </motion.div>
              )}

              {receipt && (
                <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="mt-5 space-y-3 rounded-2xl border border-verified/30 bg-verified/8 p-4" data-testid="receipt-ready">
                  <p className="flex items-center gap-2 font-semibold text-verified"><BadgeCheck className="size-4" /> Receipt published</p>
                  <div className="flex items-center gap-2">
                    <Input readOnly value={link} className="font-mono text-xs" aria-label="Receipt link" />
                    <Button size="icon" variant="outline" aria-label="Copy link" onClick={() => { void navigator.clipboard.writeText(link); toast.success("Link copied"); }}><Copy /></Button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button asChild className="gap-2"><Link href={`/r/${receipt.id}`}>Open the receipt <ArrowRight /></Link></Button>
                    <Button asChild variant="outline"><a href={`https://wa.me/?text=${encodeURIComponent(`My bank alert, proven on Stellar: ${link}`)}`} target="_blank" rel="noreferrer">Share on WhatsApp</a></Button>
                  </div>
                  {receipt.sameAlert.length > 1 && <p className="text-xs text-naira">This alert now has {receipt.sameAlert.length} receipts. Everyone who opens one will see that.</p>}
                </motion.div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function useElapsed(since: number | null) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (since === null) return;
    const t = setInterval(() => setNow(performance.now()), 100);
    return () => clearInterval(t);
  }, [since]);
  return since === null ? 0 : now - since;
}

function Field({ label, v, on }: { label: string; v: string; on: (v: string) => void }) {
  const id = `f-${label.replace(/\W+/g, "-").toLowerCase()}`;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-xs">{label}</Label>
      <Input id={id} value={v} onChange={(e) => on(e.target.value)} />
    </div>
  );
}
