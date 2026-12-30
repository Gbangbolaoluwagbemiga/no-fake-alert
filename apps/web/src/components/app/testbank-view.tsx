"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { BadgeCheck, Cpu, Download, FileSearch, Loader2, Mail, MailWarning, Send, ShieldCheck, ShieldX, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Buffer } from "buffer";
import { clients, formatNaira, humanError, shortAddress, whileBusy } from "@nofakealert/sdk";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api } from "@/lib/api";
import { verifyDkimInBrowser } from "@/lib/dkim";
import { useProver } from "@/hooks/use-prover";
import { NET } from "@/lib/config";
import { cn } from "@/lib/utils";

const STAGES = [
  { k: "loading", t: "Loading circuit" },
  { k: "parsing", t: "Reading the email" },
  { k: "witness", t: "Solving the circuit" },
  { k: "proving", t: "Generating the proof" },
] as const;

function randomSalt() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return BigInt("0x" + Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(""));
}

export function TestBankView() {
  const [form, setForm] = useState({ to: "merchant@example.com", amount: "50013.00", last4: "3456", senderName: "ADA OKAFOR", narration: "NFA-7F3K2Q", tamper: false });
  const [eml, setEml] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [dkim, setDkim] = useState<null | { ok: boolean; reason: string; signedHeaders: string[] }>(null);
  const [pem, setPem] = useState<string | null>(null);
  const prover = useProver();
  const [onchain, setOnchain] = useState<null | { ok: boolean; text: string }>(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => { fetch("/circuits/testbank-nfa2026.pem").then((r) => r.text()).then(setPem).catch(() => {}); }, []);

  const send = async () => {
    setSending(true); setDkim(null); setOnchain(null); prover.reset();
    try {
      const kobo = BigInt(Math.round(Number(form.amount.replace(/,/g, "")) * 100));
      const r = await api.alert({ to: form.to, amountKobo: kobo.toString(), last4: form.last4, senderName: form.senderName.toUpperCase(), narration: form.narration, tamper: form.tamper });
      setEml(r.eml);
      const key = pem ?? (await (await fetch("/circuits/testbank-nfa2026.pem")).text());
      if (!pem) setPem(key);
      setDkim(await verifyDkimInBrowser(r.eml, key, "alerts.testbank.nfa"));
    } catch (e) { toast.error((e as Error).message); } finally { setSending(false); }
  };

  const prove = async () => {
    if (!eml) return;
    setOnchain(null);
    try { await prover.prove(eml, { to: randomSalt(), name: randomSalt() }); } catch { /* state shows it */ }
  };

  const checkOnChain = async () => {
    if (prover.state.status !== "done") return;
    setChecking(true);
    try {
      const { proof, publicInputs } = prover.state.result;
      const inputs: Buffer[] = [];
      for (let i = 0; i < publicInputs.length; i += 32) inputs.push(Buffer.from(publicInputs.subarray(i, i + 32)));
      const sim = await whileBusy(() => clients(NET).verifier.verify({ circuit_id: NET.circuits.testbankCredit, proof: Buffer.from(proof), public_inputs: inputs }));
      const r = sim.result as unknown as { isOk(): boolean; unwrap(): { amount_kobo: bigint; bank_id: string; account_last4: number } };
      if (r.isOk()) {
        const f = r.unwrap();
        setOnchain({ ok: true, text: `nfa_verifier accepted it: ${f.bank_id} credit of ${formatNaira(f.amount_kobo)} to ****${f.account_last4}.` });
      } else setOnchain({ ok: false, text: "The verifier rejected the proof." });
    } catch (e) {
      setOnchain({ ok: false, text: humanError(e) });
    } finally { setChecking(false); }
  };

  const download = () => {
    if (!eml) return;
    const url = URL.createObjectURL(new Blob([eml], { type: "message/rfc822" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `testbank-alert-${Date.now()}.eml` });
    a.click();
    URL.revokeObjectURL(url);
  };

  const headers = eml ? parseHeaders(eml) : null;
  const s = prover.state;
  const elapsed = useElapsed(s.status === "running" ? s.startedAt : null);

  return (
    <div className="relative">
      <div className="absolute inset-x-0 top-0 -z-10 h-96" style={{ background: "radial-gradient(50% 60% at 30% 0%, color-mix(in oklch, var(--naira) 18%, transparent), transparent 70%)" }} />
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 sm:py-14">
        <div className="max-w-3xl">
          <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-naira/30 bg-naira/10 px-3 py-1 text-xs text-naira">
            <span className="font-display font-bold">TB</span> TestBank is fictional. Its DKIM key is real and registered on-chain.
          </div>
          <h1 className="font-display text-4xl font-semibold sm:text-5xl">A bank alert you can prove, <span className="text-naira">without a Nigerian bank.</span></h1>
          <p className="mt-3 text-muted-foreground">
            TestBank signs alert emails with DKIM, just like Nigerian banks. Make one, inspect it, check its signature, then prove it in this browser and have Stellar&apos;s verifier check the proof. The email never leaves your device during proving.
          </p>
        </div>

        <div className="mt-10 grid gap-6 lg:grid-cols-[0.9fr_1.1fr]">
          {/* Compose */}
          <div className="h-fit rounded-3xl border bg-card/80 p-6">
            <p className="mb-5 flex items-center gap-2 font-semibold"><Send className="size-4 text-naira" /> 1 · Make a signed alert</p>
            <div className="grid gap-4">
              <Field label="Alert inbox (To:)" v={form.to} on={(v) => setForm({ ...form, to: v })} />
              <div className="grid grid-cols-2 gap-3">
                <Field label="Amount (₦)" v={form.amount} on={(v) => setForm({ ...form, amount: v })} mono />
                <Field label="Account last 4" v={form.last4} on={(v) => setForm({ ...form, last4: v.replace(/\D/g, "").slice(0, 4) })} mono />
              </div>
              <Field label="Sender name" v={form.senderName} on={(v) => setForm({ ...form, senderName: v.toUpperCase() })} />
              <Field label="Narration (deal reference)" v={form.narration} on={(v) => setForm({ ...form, narration: v })} mono />
              <label className="flex items-center justify-between rounded-2xl border border-forged/30 bg-forged/5 p-3.5 text-sm">
                <span className="flex items-center gap-2"><MailWarning className="size-4 text-forged" /> Edit one digit after signing (forgery)</span>
                <Switch checked={form.tamper} onCheckedChange={(v) => setForm({ ...form, tamper: v })} />
              </label>
              <Button size="lg" className="gap-2" onClick={send} disabled={sending}>{sending ? <Loader2 className="animate-spin" /> : <Mail />} Send alert</Button>
            </div>
          </div>

          {/* Inbox + proof */}
          <div className="space-y-6">
            <div className="overflow-hidden rounded-3xl border bg-card/80">
              <div className="flex items-center justify-between border-b px-5 py-3">
                <p className="flex items-center gap-2 text-sm font-semibold"><FileSearch className="size-4" /> 2 · Inspect and check the signature</p>
                {eml && <Button variant="ghost" size="sm" className="gap-1.5" onClick={download}><Download /> .eml</Button>}
              </div>
              {!eml ? (
                <div className="flex h-56 flex-col items-center justify-center gap-2 text-sm text-muted-foreground"><Mail className="size-8 opacity-40" /> Your TestBank alert will land here.</div>
              ) : (
                <Tabs defaultValue="email" className="p-5">
                  <TabsList><TabsTrigger value="email">Email</TabsTrigger><TabsTrigger value="raw">Raw (what gets proven)</TabsTrigger></TabsList>
                  <TabsContent value="email" className="mt-4">
                    <div className="flex items-start gap-3">
                      <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-naira/15 font-display text-sm font-bold text-naira">TB</div>
                      <div className="min-w-0 text-sm">
                        <p className="font-semibold">{headers?.from}</p>
                        <p className="text-muted-foreground">to {headers?.to} · {headers?.date}</p>
                        <p className="mt-3 font-medium">{headers?.subject}</p>
                      </div>
                    </div>
                  </TabsContent>
                  <TabsContent value="raw" className="mt-4">
                    <pre tabIndex={0} role="region" aria-label="Full email source" className="max-h-64 overflow-auto rounded-xl bg-background/70 p-4 font-mono text-[10.5px] leading-relaxed text-muted-foreground">
                      {eml.split(/\r?\n/).slice(0, 14).map((l, i) => (
                        <div key={i} className={cn(l.startsWith("DKIM-Signature") && "text-stellar", l.startsWith("Subject") && "text-foreground")}>{l.length > 140 ? `${l.slice(0, 140)}…` : l}</div>
                      ))}
                    </pre>
                  </TabsContent>
                  <AnimatePresence>
                    {dkim && (
                      <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
                        className={cn("mt-4 flex items-start gap-3 rounded-2xl border p-4 text-sm", dkim.ok ? "border-verified/30 bg-verified/8" : "border-forged/40 bg-forged/8")}>
                        {dkim.ok ? <ShieldCheck className="mt-0.5 size-5 shrink-0 text-verified" /> : <ShieldX className="mt-0.5 size-5 shrink-0 text-forged" />}
                        <div>
                          <p className={cn("font-semibold", dkim.ok ? "text-verified" : "text-forged")}>{dkim.ok ? "DKIM signature valid" : "FORGED: DKIM signature broken"}</p>
                          <p className="text-muted-foreground">{dkim.reason} Checked with WebCrypto in your browser{dkim.signedHeaders.length ? `; signed headers: ${dkim.signedHeaders.join(", ")}` : ""}.</p>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </Tabs>
              )}
            </div>

            <div className="rounded-3xl border bg-card/80 p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="flex items-center gap-2 font-semibold"><Cpu className="size-4 text-verified" /> 3 · Prove it in this browser</p>
                <Button className="gap-2" disabled={!eml || s.status === "running"} onClick={prove}>
                  {s.status === "running" ? <Loader2 className="animate-spin" /> : <Sparkles />} Generate proof
                </Button>
              </div>
              <p className="mt-2 text-sm text-muted-foreground">noir_js + bb.js in a Web Worker. Desktop browsers take tens of seconds; Teller does the same natively in about 3s.</p>

              {s.status !== "idle" && (
                <div className="mt-5 space-y-2">
                  {STAGES.map((st, i) => {
                    const idx = s.status === "running" ? STAGES.findIndex((x) => x.k === s.stage) : s.status === "done" ? 99 : -1;
                    const p = i < idx ? "done" : i === idx ? "active" : "idle";
                    return (
                      <div key={st.k} className="flex items-center gap-3 text-sm">
                        <span className={cn("flex size-6 items-center justify-center rounded-full border", p === "done" && "border-verified bg-verified text-primary-foreground", p === "active" && "border-verified text-verified")}>
                          {p === "active" ? <Loader2 className="size-3.5 animate-spin" /> : p === "done" ? <BadgeCheck className="size-3.5" /> : <span className="size-1.5 rounded-full bg-muted-foreground/50" />}
                        </span>
                        <span className={cn(p === "idle" && "text-muted-foreground")}>{st.t}</span>
                        {p === "active" && <span className="ml-auto font-mono text-xs tabular text-muted-foreground">{(elapsed / 1000).toFixed(1)}s</span>}
                      </div>
                    );
                  })}
                </div>
              )}

              {s.status === "error" && <p className="mt-4 rounded-2xl border border-forged/40 bg-forged/8 p-4 text-sm text-forged">{s.message}</p>}

              {s.status === "done" && (
                <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="mt-5 space-y-4">
                  <div className="grid grid-cols-3 gap-3 text-center">
                    <Metric v={`${(s.totalMs / 1000).toFixed(1)}s`} k="total in browser" />
                    <Metric v={`${(s.result.proof.length / 1024).toFixed(1)} KB`} k="proof size" />
                    <Metric v={String(s.result.threads)} k={s.result.threads > 1 ? "threads" : "thread"} />
                  </div>
                  <div className="rounded-2xl border bg-background/50 p-4 font-mono text-xs">
                    <p className="mb-2 font-sans text-sm font-medium">Public outputs: all the chain ever sees</p>
                    {[
                      ["amount_kobo", formatNaira(BigInt(s.result.outputs.amountKobo ?? 0))],
                      ["reference", s.result.outputs.referenceText || "–"],
                      ["account_last4", s.result.outputs.accountLast4],
                      ["timestamp", new Date(Number(s.result.outputs.timestamp) * 1000).toISOString()],
                      ["to_hash (salted)", shortAddress(BigInt(s.result.outputs.toHash ?? 0).toString(16), 8)],
                      ["nullifier", shortAddress(BigInt(s.result.outputs.nullifier ?? 0).toString(16), 8)],
                      ["key_hash", shortAddress(BigInt(s.result.outputs.keyHash ?? 0).toString(16), 8)],
                    ].map(([k, v]) => <div key={k} className="flex justify-between gap-3 py-0.5"><span className="text-muted-foreground">{k}</span><span>{v}</span></div>)}
                  </div>
                  <Button variant="outline" className="w-full gap-2" disabled={checking} onClick={checkOnChain}>
                    {checking ? <Loader2 className="animate-spin" /> : <ShieldCheck />} Check this proof with nfa_verifier on testnet
                  </Button>
                  {onchain && (
                    <p className={cn("flex items-start gap-2 rounded-2xl border p-4 text-sm", onchain.ok ? "border-verified/30 bg-verified/8 text-verified" : "border-forged/40 bg-forged/8 text-forged")}>
                      {onchain.ok ? <BadgeCheck className="mt-0.5 size-4 shrink-0" /> : <ShieldX className="mt-0.5 size-4 shrink-0" />} {onchain.text} (read-only simulation; nothing is spent.)
                    </p>
                  )}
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

function Field({ label, v, on, mono }: { label: string; v: string; on: (v: string) => void; mono?: boolean }) {
  const id = label.replace(/\W+/g, "-").toLowerCase();
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id} className="text-xs text-muted-foreground">{label}</Label>
      <Input id={id} value={v} onChange={(e) => on(e.target.value)} className={cn(mono && "font-mono")} />
    </div>
  );
}

function Metric({ v, k }: { v: string; k: string }) {
  return <div className="rounded-2xl border bg-background/40 p-3"><p className="font-display text-2xl font-semibold tabular">{v}</p><p className="text-[11px] text-muted-foreground">{k}</p></div>;
}

function parseHeaders(eml: string) {
  const get = (n: string) => new RegExp(`^${n}: (.*)$`, "mi").exec(eml)?.[1] ?? "";
  return { from: get("From"), to: get("To"), subject: get("Subject"), date: get("Date") };
}
