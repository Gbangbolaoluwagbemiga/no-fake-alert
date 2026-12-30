"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { CheckCircle2, Circle, FileUp, Loader2, MailCheck, RotateCcw, Send, ShieldCheck, XCircle } from "lucide-react";
import { Buffer } from "buffer";
import { clients, humanError, whileBusy } from "@nofakealert/sdk";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/api";
import { verifyDkimInBrowser } from "@/lib/dkim";
import { useProver } from "@/hooks/use-prover";
import { NET } from "@/lib/config";
import { allOk, bankOf, fingerprint, postcheck, precheck, profileComplete, type AlertProfile, type Check, type CheckId, type LiveBankId } from "@/lib/onboarding";
import { cn } from "@/lib/utils";

export interface MerchantProfile extends AlertProfile {
  /**
   * Set when a test alert for exactly these details passed every check (see fingerprint). `bank`
   * is the bank that alert came from: the ad commits to it (TestBank when absent, older profiles).
   */
  verified?: { fp: string; at: number; proveMs: number; bank?: LiveBankId };
}

export const setupVerified = (p: MerchantProfile) => !!p.verified && p.verified.fp === fingerprint(p);

const PLAN: Array<{ id: CheckId; label: string }> = [
  { id: "bank", label: "Bank template" },
  { id: "inbox", label: "Sent to your inbox" },
  { id: "signed", label: "Bank signature intact" },
  { id: "proof", label: "Proof made in this browser" },
  { id: "verifier", label: "Stellar verifier accepts it" },
  { id: "binding", label: "Proof binds your inbox" },
  { id: "account", label: "Account last 4 match" },
  { id: "registry", label: "Key live in the registry" },
];

/**
 * Step-by-step merchant onboarding: details → a test alert (TestBank's, or the merchant's own .eml)
 * → the same checks a buyer's payment will face. Ads unlock only after all of them pass.
 * The email is read and proven here; only the proof goes to the RPC for a read-only simulation.
 */
export function OnboardingWizard({ profile, save }: { profile: MerchantProfile; save: (p: MerchantProfile) => void }) {
  const prover = useProver();
  const [checks, setChecks] = useState<Check[]>([]);
  const [running, setRunning] = useState<CheckId | "send" | null>(null);
  const done = setupVerified(profile);
  const complete = profileComplete(profile);
  const edit = (patch: Partial<AlertProfile>) => { setChecks([]); save({ ...profile, ...patch }); };

  const run = async (eml: string) => {
    const out: Check[] = [];
    const push = (c: Check[]) => { out.push(...c); setChecks([...out]); return allOk(c); };
    let stage: CheckId = "bank";
    const at = (s: CheckId) => { stage = s; setRunning(s); };
    try {
      at("bank");
      if (!push(precheck(eml, profile))) return;
      const bank = bankOf(eml)!;
      at("signed");
      const pem = await (await fetch(bank.pem)).text();
      const sig = await verifyDkimInBrowser(eml, pem, bank.dkimDomain);
      if (!push([{ id: "signed", ok: sig.ok, label: "Bank signature intact", detail: sig.reason }])) return;

      at("proof");
      const started = performance.now();
      const r = await prover.prove(eml, { to: BigInt(profile.toSalt), name: BigInt(profile.nameSalt) }, "credit", bank.id).catch((e: Error) => e);
      if (r instanceof Error) { push([{ id: "proof", ok: false, label: "Proof made in this browser", detail: r.message }]); return; }
      const proveMs = Math.round(performance.now() - started);
      push([{ id: "proof", ok: true, label: "Proof made in this browser", detail: `Zero-knowledge UltraHonk proof in ${(proveMs / 1000).toFixed(1)} s. The email never left this device.` }]);

      at("verifier");
      const inputs: Buffer[] = [];
      for (let i = 0; i < r.publicInputs.length; i += 32) inputs.push(Buffer.from(r.publicInputs.subarray(i, i + 32)));
      const c = clients(NET);
      const sim = (await whileBusy(() => c.verifier.verify({ circuit_id: bank.id === "GTBANK" ? NET.circuits.gtbankCredit : NET.circuits.testbankCredit, proof: Buffer.from(r.proof), public_inputs: inputs }))).result as unknown as {
        isOk(): boolean; unwrap(): { bank_id: string; kind: number; account_last4: number; to_hash: Buffer; amount_kobo: bigint; timestamp: bigint; key_hash: Buffer; dkim_domain_hash: Buffer; from_domain_hash: Buffer };
      };
      if (!sim.isOk()) { push([{ id: "verifier", ok: false, label: "Stellar verifier accepts it", detail: "nfa_verifier rejected the proof." }]); return; }
      const f = sim.unwrap();
      const valid = (await whileBusy(() => c.registry.is_valid({ bank_id: f.bank_id, key_hash: f.key_hash, dkim_domain_hash: f.dkim_domain_hash, from_domain_hash: f.from_domain_hash, timestamp: f.timestamp, kind: f.kind }))).result;
      const { initHasher, commitments } = await import("@nofakealert/prover/browser");
      await initHasher();
      const post = postcheck(f, commitments.toAddress(profile.alertAddress, BigInt(profile.toSalt)), profile, valid, bank.id);
      push(post);
      if (allOk(out)) save({ ...profile, verified: { fp: fingerprint(profile), at: Date.now(), proveMs, bank: bank.id } });
    } catch (e) {
      push([{ id: stage, ok: false, label: "Check stopped", detail: humanError(e) }]);
    } finally { setRunning(null); }
  };

  const sendTest = async () => {
    setChecks([]); setRunning("send");
    try {
      const r = await api.alert({ to: profile.alertAddress, amountKobo: "100", last4: profile.last4, senderName: "NFA SETUP CHECK", narration: "SETUP CHECK", tamper: false });
      await run(r.eml);
    } catch (e) {
      setChecks([{ id: "bank", ok: false, label: "Test alert", detail: humanError(e) }]); setRunning(null);
    }
  };

  const upload = async (file: File) => { setChecks([]); await run(await file.text()); };

  return (
    <section className="rounded-3xl border bg-card/70 p-6" data-testid="onboarding">
      <div className="mb-1 flex items-center gap-2 font-semibold">
        <MailCheck className="size-4 text-verified" /> Set up your alerts
        {done && <span className="ml-auto rounded-full border border-verified/40 px-2.5 py-0.5 text-xs text-verified">verified</span>}
      </div>
      <p className="mb-5 text-xs text-muted-foreground">Before your first ad, one alert goes through every check a buyer&apos;s payment will face. Your details stay on this device; the escrow stores only salted hashes.</p>

      <Step n={1} title="Your alert details" ok={complete}>
        <div className="grid gap-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Alert inbox (your bank emails it)" value={profile.alertAddress} onChange={(v) => edit({ alertAddress: v.trim().toLowerCase() })} />
            <Field label="Account last 4" value={profile.last4} onChange={(v) => edit({ last4: v.replace(/\D/g, "").slice(0, 4) })} mono />
          </div>
          <Field label="Account name (as the bank prints it)" value={profile.name} onChange={(v) => edit({ name: v.toUpperCase() })} />
          {!complete && <p className="text-xs text-muted-foreground">Inbox, 4 digits, and the account name in capital letters.</p>}
        </div>
      </Step>

      <Step n={2} title="Prove one alert end to end" ok={done}>
        {done && checks.length === 0 ? (
          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-verified/30 bg-verified/8 p-3 text-sm">
            <ShieldCheck className="size-4 text-verified" />
            <span>Checked {new Date(profile.verified!.at).toLocaleString()} · proof in {(profile.verified!.proveMs / 1000).toFixed(1)} s</span>
            <Button size="sm" variant="ghost" className="ml-auto gap-1.5" disabled={!!running} onClick={sendTest}><RotateCcw /> Re-run</Button>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button className="gap-2" disabled={!complete || !!running} onClick={sendTest}>
              {running === "send" ? <Loader2 className="animate-spin" /> : <Send />} Send me a ₦1.00 TestBank alert
            </Button>
            <label className={cn("inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm hover:bg-secondary", (!complete || running) && "pointer-events-none opacity-50")}>
              <FileUp className="size-4" /> Use my own alert (.eml)
              <input type="file" accept=".eml,message/rfc822" className="hidden" data-testid="onboarding-eml" onChange={(e) => { const file = e.target.files?.[0]; if (file) void upload(file); e.target.value = ""; }} />
            </label>
          </div>
        )}
        <AnimatePresence initial={false}>
          {(checks.length > 0 || running) && (
            <motion.ol initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="mt-4 space-y-2">
              {PLAN.map((p) => {
                const c = checks.find((x) => x.id === p.id);
                const failedEarlier = checks.some((x) => !x.ok) && !c;
                const active = running === p.id || (running === "verifier" && ["binding", "account", "registry"].includes(p.id) && !c);
                if (failedEarlier) return null;
                return (
                  <motion.li key={p.id} layout initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} className="flex gap-2.5 text-sm" data-check={p.id} data-ok={c ? String(c.ok) : undefined}>
                    {c ? (c.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-verified" /> : <XCircle className="mt-0.5 size-4 shrink-0 text-forged" />)
                      : active ? <Loader2 className="mt-0.5 size-4 shrink-0 animate-spin text-verified" /> : <Circle className="mt-0.5 size-4 shrink-0 text-muted-foreground/40" />}
                    <div className="min-w-0">
                      <p className={cn("font-medium", !c && !active && "text-muted-foreground")}>{p.label}{active && p.id === "proof" && prover.state.status === "running" ? ` · ${prover.state.stage}…` : ""}</p>
                      {c && <p className={cn("text-xs", c.ok ? "text-muted-foreground" : "text-forged")}>{c.detail}</p>}
                    </div>
                  </motion.li>
                );
              })}
            </motion.ol>
          )}
        </AnimatePresence>
        <p className="mt-3 text-[11px] text-muted-foreground">Live in the testnet registry: TestBank (demo) and GTBank (real; load one of your own GTBank credit alerts). Other banks&apos; alerts are read and reported here. Zenith (beta) works on the Verify page and for platform orders, but not for ads yet.</p>
      </Step>
    </section>
  );
}

function Step({ n, title, ok, children }: { n: number; title: string; ok: boolean; children: React.ReactNode }) {
  return (
    <div className="relative border-l pl-5 pb-5 last:pb-0">
      <span className={cn("absolute -left-3 top-0 flex size-6 items-center justify-center rounded-full border bg-background text-xs font-semibold", ok && "border-verified bg-verified text-white")}>
        {ok ? <CheckCircle2 className="size-4" /> : n}
      </span>
      <p className="mb-3 text-sm font-semibold">{title}</p>
      {children}
    </div>
  );
}

function Field({ label, value, onChange, mono }: { label: string; value: string; onChange: (v: string) => void; mono?: boolean }) {
  const id = label.replace(/\W+/g, "-").toLowerCase();
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id} className="text-xs text-muted-foreground">{label}</Label>
      <Input id={id} value={value} onChange={(e) => onChange(e.target.value)} className={cn(mono && "font-mono")} />
    </div>
  );
}
