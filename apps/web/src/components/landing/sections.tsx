"use client";

import Link from "next/link";
import { motion } from "motion/react";
import {
  ArrowRight, Bot, Check, Clock, Code2, Cpu, EyeOff, Fingerprint, Gavel, Lock, MailCheck, ShieldCheck, Smartphone, Sparkles, Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { THREATS } from "@/lib/threats";
import { cn } from "@/lib/utils";

const fadeUp = {
  initial: { opacity: 0, y: 24 },
  whileInView: { opacity: 1, y: 0 },
  viewport: { once: true, margin: "-80px" },
  transition: { duration: 0.6, ease: [0.16, 1, 0.3, 1] as const },
};

export function SectionHeading({ eyebrow, title, children }: { eyebrow: string; title: React.ReactNode; children?: React.ReactNode }) {
  return (
    <motion.div {...fadeUp} className="mx-auto mb-12 max-w-2xl text-center">
      <p className="mb-3 text-xs font-semibold uppercase tracking-[0.2em] text-verified">{eyebrow}</p>
      <h2 className="font-display text-4xl font-semibold leading-[1.05] sm:text-5xl">{title}</h2>
      {children && <p className="mt-4 text-pretty text-muted-foreground sm:text-lg">{children}</p>}
    </motion.div>
  );
}

/* ---------- The problem ---------- */

export function Problem() {
  const lies = [
    { t: "The Photoshopped screenshot", d: "Same font, same logo, same green tick. Pixels prove nothing." },
    { t: "The spoofed SMS", d: "Sender IDs can be faked. The bank's name at the top means nothing." },
    { t: "“I don’t see it yet”", d: "The merchant waits, the buyer insists, and the platform's support team has to guess who is lying." },
  ];
  return (
    <section className="mx-auto max-w-7xl px-4 py-24 sm:px-6">
      <div className="grid items-center gap-12 lg:grid-cols-[1fr_1.1fr]">
        <motion.div {...fadeUp}>
          <p className="mb-3 text-xs font-semibold uppercase tracking-[0.2em] text-forged">The fake alert</p>
          <h2 className="font-display text-4xl font-semibold leading-[1.05] sm:text-5xl">
            Every naira P2P platform still checks payment by eye.
          </h2>
          <p className="mt-5 max-w-lg text-muted-foreground sm:text-lg">
            Since the big exchanges left naira P2P, platforms, OTC desks and their merchants settle with strangers on a screenshot or an SMS.
            The scam is old and it still works, because a picture of a payment looks exactly like a payment. Each platform fights it alone,
            in its own appeals queue.
          </p>
        </motion.div>
        <div className="space-y-3">
          {lies.map((l, i) => (
            <motion.div key={l.t} {...fadeUp} transition={{ ...fadeUp.transition, delay: i * 0.1 }}
              className="group flex items-start gap-4 rounded-2xl border border-border/70 bg-card/60 p-5 transition-colors hover:border-forged/40">
              <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-forged/12 font-mono text-xs text-forged">0{i + 1}</span>
              <div>
                <p className="font-medium">{l.t}</p>
                <p className="text-sm text-muted-foreground">{l.d}</p>
              </div>
              <span className="ml-auto self-center rounded-md border border-forged/40 px-2 py-0.5 font-mono text-[10px] tracking-widest text-forged opacity-60 transition-opacity group-hover:opacity-100">REJECTED</span>
            </motion.div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ---------- How it works ---------- */

const STEPS = [
  {
    icon: MailCheck,
    title: "The bank signs the alert",
    body: "Nigerian banks sign alert emails with DKIM. Change one character and the signature breaks. That signature is the bank's word, in maths.",
    visual: "dkim",
  },
  {
    icon: Cpu,
    title: "The merchant's Teller proves it",
    body: "Teller, running on the merchant's own machine, checks the bank's signature and builds a zero-knowledge proof (Noir) that reveals only the amount, recipient, time and a few hashes. The email never leaves that machine.",
    visual: "prove",
  },
  {
    icon: Zap,
    title: "Stellar marks the order paid",
    body: "The contract verifies the proof, checks the bank's key in a public registry and spends the alert, so it can never pay a second order on any platform. The platform gets a signed webhook and releases its own escrow.",
    visual: "release",
  },
] as const;

export function HowItWorks() {
  return (
    <section id="how" className="relative mx-auto max-w-7xl px-4 py-24 sm:px-6">
      <SectionHeading eyebrow="How it works" title={<>Three steps. <span className="text-gradient">Zero trust.</span></>}>
        Not the buyer&apos;s word, not the merchant&apos;s word, not the platform&apos;s, not ours. Only the bank&apos;s signature counts.
      </SectionHeading>
      <div className="relative grid gap-5 md:grid-cols-3">
        <div className="absolute left-0 right-0 top-[76px] hidden h-px md:block">
          <motion.div initial={{ scaleX: 0 }} whileInView={{ scaleX: 1 }} viewport={{ once: true }} transition={{ duration: 1.6, ease: [0.16, 1, 0.3, 1] }}
            className="h-px origin-left bg-gradient-to-r from-transparent via-verified/60 to-transparent" />
        </div>
        {STEPS.map((s, i) => (
          <motion.div key={s.title} {...fadeUp} transition={{ ...fadeUp.transition, delay: i * 0.15 }}
            className="relative rounded-3xl border border-border/70 bg-card/60 p-6 backdrop-blur">
            <div className="mb-6 flex items-center gap-3">
              <div className="relative flex size-12 items-center justify-center rounded-2xl bg-verified/12 text-verified ring-1 ring-verified/25">
                <s.icon className="size-5" />
              </div>
              <span className="font-mono text-xs text-muted-foreground">STEP 0{i + 1}</span>
            </div>
            <StepVisual kind={s.visual} />
            <h3 className="mt-6 font-display text-2xl font-semibold">{s.title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{s.body}</p>
          </motion.div>
        ))}
      </div>
    </section>
  );
}

function StepVisual({ kind }: { kind: "dkim" | "prove" | "release" }) {
  if (kind === "dkim")
    return (
      <div className="h-32 overflow-hidden rounded-2xl border border-border/60 bg-background/60 p-3 font-mono text-[10px] leading-relaxed text-muted-foreground">
        <p><span className="text-stellar">DKIM-Signature:</span> v=1; a=rsa-sha256;</p>
        <p className="pl-3">d=<span className="text-verified">alerts.testbank.nfa</span>; s=nfa2026;</p>
        <p className="pl-3">h=from:to:subject:date;</p>
        <p className="pl-3 break-all">b=<motion.span initial={{ opacity: 0.3 }} animate={{ opacity: [0.3, 1, 0.3] }} transition={{ duration: 2.4, repeat: Infinity }}>kX9fQ2mZ1aR8…pL4vT0wE=</motion.span></p>
        <p className="mt-1"><span className="text-stellar">Subject:</span> Credit: NGN 50,190.00 to ****3456</p>
      </div>
    );
  if (kind === "prove")
    return (
      <div className="flex h-32 items-center justify-center gap-5 rounded-2xl border border-border/60 bg-background/60">
        <div className="relative size-20">
          <svg viewBox="0 0 80 80" className="size-full -rotate-90">
            <circle cx="40" cy="40" r="34" className="fill-none stroke-border" strokeWidth="6" />
            <motion.circle cx="40" cy="40" r="34" className="fill-none stroke-verified" strokeWidth="6" strokeLinecap="round"
              initial={{ pathLength: 0 }} whileInView={{ pathLength: 1 }} viewport={{ once: false }} transition={{ duration: 2.3, ease: "easeInOut" }} />
          </svg>
          <Lock className="absolute inset-0 m-auto size-6 text-verified" />
        </div>
        <div className="text-xs">
          <p className="font-display text-2xl font-semibold tabular">2.3s</p>
          <p className="text-muted-foreground">native proof</p>
          <p className="mt-1 flex items-center gap-1 text-verified"><EyeOff className="size-3" /> email stays local</p>
        </div>
      </div>
    );
  return (
    <div className="relative flex h-32 items-center justify-between overflow-hidden rounded-2xl border border-border/60 bg-background/60 px-5">
      <div className="text-center"><ShieldCheck className="mx-auto size-7 text-stellar" /><p className="mt-1 text-[10px] text-muted-foreground">verifier</p></div>
      <div className="relative mx-3 h-px flex-1 bg-border">
        <motion.span className="absolute -top-1.5 size-3 rounded-full bg-verified shadow-[0_0_14px_var(--verified)]"
          animate={{ left: ["0%", "100%"] }} transition={{ duration: 1.6, repeat: Infinity, ease: "easeInOut", repeatDelay: 0.6 }} />
      </div>
      <div className="text-center"><p className="font-display text-lg font-semibold text-verified">PAID</p><p className="text-[10px] text-muted-foreground">webhook to the platform</p></div>
    </div>
  );
}

/* ---------- For platforms ---------- */

const PLATFORM_TS = `import { orderIdFor, openOrder, verifyWebhook } from "@nofakealert/sdk";

// 1. Your order, opened on nfa_attest (fees can be sponsored)
const orderId = await orderIdFor("order-8812");
const { order } = await openOrder({ signer }, {
  orderId, bankId: "TESTBANK",
  recipientLast4: 1234, amountKobo: 5_000_000n,
});
// show the buyer order.amount_kobo: a unique amount, e.g. ₦50,013.00

// 2. Teller proves the alert; you get a signed webhook
if (await verifyWebhook(secret, rawBody, req.headers["nfa-signature"])) {
  releaseEscrow("order-8812");   // 3. your escrow, your rules
}`;

export function ForPlatforms() {
  const points = [
    { icon: Lock, t: "You keep your escrow and your users", d: "NFA only answers one question: did this naira really arrive? Releasing stays yours." },
    { icon: ShieldCheck, t: "One alert pays one order, on every platform", d: "Each alert is spent on-chain. A scammer can't show the same real alert on two platforms." },
    { icon: Fingerprint, t: "Nothing to trust", d: "nfa_attest holds no funds and has no admin. Built from a tagged release in GitHub Actions and attested." },
  ];
  return (
    <section id="platforms" className="mx-auto max-w-7xl px-4 py-24 sm:px-6">
      <div className="grid items-center gap-10 lg:grid-cols-2">
        <motion.div {...fadeUp}>
          <p className="mb-3 text-xs font-semibold uppercase tracking-[0.2em] text-verified">For P2P platforms and OTC desks</p>
          <h2 className="font-display text-4xl font-semibold leading-[1.05] sm:text-5xl">Proof of payment in one integration.</h2>
          <p className="mt-4 text-muted-foreground sm:text-lg">
            Open an order with one call. When the merchant&apos;s bank alert is proven on Stellar, you get a signed webhook, or read it on-chain yourself.
          </p>
          <div className="mt-8 space-y-4">
            {points.map((x) => (
              <div key={x.t} className="flex gap-4">
                <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-verified/12 text-verified"><x.icon className="size-5" /></div>
                <div><p className="font-medium">{x.t}</p><p className="text-sm text-muted-foreground">{x.d}</p></div>
              </div>
            ))}
          </div>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button asChild className="gap-2"><Link href="/platforms">See it on two platforms <ArrowRight /></Link></Button>
            <Button asChild variant="outline"><Link href="/developers">API and SDK</Link></Button>
          </div>
          <p className="mt-4 text-xs text-muted-foreground">Designed for platforms to integrate. No platform has integrated yet; the two on the demo page are fictional.</p>
        </motion.div>
        <motion.div {...fadeUp} transition={{ ...fadeUp.transition, delay: 0.1 }} className="overflow-hidden rounded-3xl border border-border/70 bg-[oklch(0.11_0.01_170)] shadow-2xl">
          <div className="flex items-center gap-1.5 border-b border-white/5 px-4 py-3">
            <span className="size-2.5 rounded-full bg-forged/70" /><span className="size-2.5 rounded-full bg-naira/70" /><span className="size-2.5 rounded-full bg-verified/70" />
            <span className="ml-3 font-mono text-[11px] text-white/40">your-platform.ts</span>
          </div>
          <pre className="overflow-x-auto p-5 font-mono text-[12.5px] leading-relaxed text-white/85"><code>{PLATFORM_TS}</code></pre>
        </motion.div>
      </div>
    </section>
  );
}

/* ---------- For traders ---------- */

export function ForTraders() {
  const steps = [
    { icon: MailCheck, t: "Load the bank's alert", d: "The email the bank sent you, opened in this browser. It never leaves your device." },
    { icon: Cpu, t: "Your browser proves it", d: "The bank's signature is checked and turned into a zero-knowledge proof in seconds." },
    { icon: ShieldCheck, t: "Share one link", d: "The other side opens it and checks the proof against Stellar themselves. A fake can't pass." },
  ];
  return (
    <section id="traders" className="mx-auto max-w-7xl px-4 py-24 sm:px-6">
      <SectionHeading eyebrow="For traders on any platform" title={<>Stop sending screenshots. <span className="text-gradient">Send proof.</span></>}>
        Whatever platform you trade on, you can prove a payment is real: a debit alert if you paid, a credit alert if you got paid.
      </SectionHeading>
      <div className="grid gap-5 md:grid-cols-3">
        {steps.map((x, i) => (
          <motion.div key={x.t} {...fadeUp} transition={{ ...fadeUp.transition, delay: i * 0.1 }} className="rounded-3xl border border-border/70 bg-card/60 p-6">
            <div className="flex items-center gap-3">
              <div className="flex size-10 items-center justify-center rounded-xl bg-verified/12 text-verified"><x.icon className="size-5" /></div>
              <span className="font-mono text-xs text-muted-foreground">0{i + 1}</span>
            </div>
            <p className="mt-5 font-display text-xl font-semibold">{x.t}</p>
            <p className="mt-1 text-sm text-muted-foreground">{x.d}</p>
          </motion.div>
        ))}
      </div>
      <div className="mt-8 flex flex-col items-center gap-3">
        <Button asChild size="lg" className="gap-2"><Link href="/verify">Verify an alert <ArrowRight /></Link></Button>
        <p className="text-xs text-muted-foreground">Works with TestBank today. Real Nigerian banks are added once their alert format is checked and their key is in the on-chain registry.</p>
      </div>
    </section>
  );
}

/* ---------- Proven vs private ---------- */

export function ProvenPrivate() {
  const proven = [["Bank", "TestBank (key in the on-chain registry)"], ["Amount", "₦50,190.00 exactly"], ["Paid to", "the merchant's account ****3456"], ["Reference", "NFA-KKMMZG"], ["Time", "after the order opened"]];
  const hidden = ["Your balance", "Every other transaction", "Sender's full account number", "Message body and footers", "Your email contents"];
  return (
    <section className="mx-auto max-w-7xl px-4 py-24 sm:px-6">
      <SectionHeading eyebrow="Privacy" title="Proves the payment. Not your life.">
        The proof carries five facts and a few hashes. Everything else in the email stays on your device.
      </SectionHeading>
      <div className="grid gap-5 md:grid-cols-2">
        <motion.div {...fadeUp} className="ring-glow rounded-3xl border border-verified/30 bg-card/70 p-6">
          <p className="mb-5 flex items-center gap-2 text-sm font-semibold text-verified"><Check className="size-4" /> Proven on-chain</p>
          <dl className="space-y-3">
            {proven.map(([k, v], i) => (
              <motion.div key={k} initial={{ opacity: 0, x: -12 }} whileInView={{ opacity: 1, x: 0 }} viewport={{ once: true }} transition={{ delay: 0.1 + i * 0.08 }}
                className="flex items-baseline justify-between gap-4 border-b border-border/50 pb-3 last:border-0">
                <dt className="text-sm text-muted-foreground">{k}</dt><dd className="text-right font-medium">{v}</dd>
              </motion.div>
            ))}
          </dl>
        </motion.div>
        <motion.div {...fadeUp} transition={{ ...fadeUp.transition, delay: 0.1 }} className="rounded-3xl border border-border/70 bg-card/40 p-6">
          <p className="mb-5 flex items-center gap-2 text-sm font-semibold text-muted-foreground"><EyeOff className="size-4" /> Never sent or published</p>
          <ul className="space-y-3">
            {hidden.map((h) => (
              <li key={h} className="flex items-center justify-between gap-4 border-b border-border/40 pb-3 last:border-0">
                <span className="text-sm text-muted-foreground">{h}</span>
                <span className="h-3 w-28 rounded bg-muted-foreground/30 blur-[3px]" />
              </li>
            ))}
          </ul>
          <p className="mt-5 text-xs text-muted-foreground">
            Honest note: the email never leaves the device that proves it, and the chain receives only the proof and its public outputs. The proofs are zero-knowledge (UltraHonk with masking), so even the proof reveals nothing beyond those outputs. The upstream zero-knowledge verifier code is new and not yet audited (D-028 in the repo).
          </p>
        </motion.div>
      </div>
    </section>
  );
}

/* ---------- Both proofs ---------- */

export function BothProofs() {
  const paths = [
    { icon: Zap, tone: "verified", title: "Auto-release", who: "the merchant's Teller agent", body: "The merchant's own credit alert, proven automatically. USDC goes to the buyer in seconds.", tag: "Happy path" },
    { icon: ShieldCheck, tone: "stellar", title: "Payer protection", who: "the buyer", body: "Prove your debit alert. If the merchant does nothing in the window, the buyer can finalise and get paid.", tag: "Merchant asleep?" },
    { icon: Gavel, tone: "naira", title: "Bonded dispute", who: "either side", body: "“Not received” needs a bond. An arbiter rules; the loser's bond is slashed. A late credit resolves it instantly.", tag: "Reversal?" },
  ] as const;
  return (
    <section className="mx-auto max-w-7xl px-4 py-24 sm:px-6">
      <SectionHeading eyebrow="How this reference app protects both sides" title="Every side has a reason to prove.">
        NFA&apos;s USDC market shows what a complete settlement looks like on these proofs: funds locked on-chain, a credit proof, a debit proof and a bonded dispute.
        A credit proof alone fails when the seller won&apos;t prove; a debit proof alone fails when the money never lands. So it uses both.
      </SectionHeading>
      <div className="grid gap-5 md:grid-cols-3">
        {paths.map((p, i) => (
          <motion.div key={p.title} {...fadeUp} transition={{ ...fadeUp.transition, delay: i * 0.12 }} whileHover={{ y: -6 }}
            className="group relative overflow-hidden rounded-3xl border border-border/70 bg-card/60 p-6">
            <div className={cn("absolute -right-12 -top-12 size-40 rounded-full blur-3xl transition-opacity group-hover:opacity-100 opacity-40",
              p.tone === "verified" ? "bg-verified/25" : p.tone === "stellar" ? "bg-stellar/25" : "bg-naira/25")} />
            <span className="rounded-full border border-border px-2.5 py-1 text-[11px] text-muted-foreground">{p.tag}</span>
            <p.icon className={cn("mt-6 size-8", p.tone === "verified" ? "text-verified" : p.tone === "stellar" ? "text-stellar" : "text-naira")} />
            <h3 className="mt-4 font-display text-2xl font-semibold">{p.title}</h3>
            <p className="text-xs text-muted-foreground">proved by {p.who}</p>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{p.body}</p>
          </motion.div>
        ))}
      </div>
    </section>
  );
}

/* ---------- Threat wall ---------- */

export function ThreatWall() {
  const tested = THREATS.filter((t) => t.status === "tested").length;
  return (
    <section className="mx-auto max-w-7xl px-4 py-24 sm:px-6">
      <SectionHeading eyebrow="Threat model" title={<>{THREATS.length} attacks. <span className="text-verified">{tested}</span> with passing tests.</>}>
        Each row in the threat model names the test that defends it. The rest are marked honestly as partial or pending.
      </SectionHeading>
      <div className="flex flex-wrap justify-center gap-2">
        {THREATS.map((t, i) => (
          <Tooltip key={t.id}>
            <TooltipTrigger asChild>
              <motion.button initial={{ opacity: 0, scale: 0.9 }} whileInView={{ opacity: 1, scale: 1 }} viewport={{ once: true }} transition={{ delay: i * 0.015 }}
                className={cn("flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs transition-colors",
                  t.status === "tested" ? "border-verified/30 bg-verified/8 hover:bg-verified/15" : t.status === "partial" ? "border-naira/30 bg-naira/8 hover:bg-naira/15" : "border-border bg-muted/40 hover:bg-muted")}>
                <span className="font-mono text-[10px] text-muted-foreground">{t.id}</span>
                <span>{t.attack}</span>
                <span className={cn("size-1.5 rounded-full", t.status === "tested" ? "bg-verified" : t.status === "partial" ? "bg-naira" : "bg-muted-foreground")} />
              </motion.button>
            </TooltipTrigger>
            <TooltipContent className="max-w-64"><p className="font-medium">{t.defence}</p><p className="mt-1 opacity-70">Status: {t.status}</p></TooltipContent>
          </Tooltip>
        ))}
      </div>
      <div className="mt-6 flex justify-center gap-5 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-verified" /> tested</span>
        <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-naira" /> partial</span>
        <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-muted-foreground" /> pending</span>
      </div>
    </section>
  );
}

/* ---------- Developers ---------- */

const RUST = `let facts = verify_naira_payment(&env, &verifier, &registry,
    &circuit, &proof, &inputs, &Expected {
        bank_id, kind: AlertKind::Credit,
        amount_kobo: 5_019_000,          // ₦50,190.00 exactly
        not_before: milestone.created_at,
        recipient_email_hash: Some(hash),
        ..
    })?;
token.transfer(&contract, &freelancer, &amount);`;

export function Developers() {
  const tiles = [
    { icon: Code2, t: "Rust crate", d: "nfa-interface: one call to accept a naira transfer in any Soroban contract." },
    { icon: Sparkles, t: "TypeScript SDK", d: "openOrder, verifyWebhook and typed clients for every contract, plus formatting and error helpers." },
    { icon: Bot, t: "MCP server", d: "Let Claude list ads, open deals and check status. Write tools are opt-in." },
  ];
  return (
    <section className="mx-auto max-w-7xl px-4 py-24 sm:px-6">
      <div className="grid items-center gap-10 lg:grid-cols-2">
        <motion.div {...fadeUp}>
          <p className="mb-3 text-xs font-semibold uppercase tracking-[0.2em] text-stellar">For builders</p>
          <h2 className="font-display text-4xl font-semibold leading-[1.05] sm:text-5xl">A building block, not just an app.</h2>
          <p className="mt-4 text-muted-foreground sm:text-lg">
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-sm">verify_naira_payment()</code> lets any Stellar contract accept a Nigerian bank transfer without trusting anyone. Platforms use it through <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-sm">nfa_attest</code>; our reference market and the Naira Match Fund are built on it too.
          </p>
          <div className="mt-8 space-y-4">
            {tiles.map((x) => (
              <div key={x.t} className="flex gap-4">
                <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-stellar/12 text-stellar"><x.icon className="size-5" /></div>
                <div><p className="font-medium">{x.t}</p><p className="text-sm text-muted-foreground">{x.d}</p></div>
              </div>
            ))}
          </div>
          <Button asChild variant="outline" className="mt-8 gap-2"><Link href="/developers">Developer docs <ArrowRight /></Link></Button>
        </motion.div>
        <motion.div {...fadeUp} transition={{ ...fadeUp.transition, delay: 0.1 }} className="overflow-hidden rounded-3xl border border-border/70 bg-[oklch(0.11_0.01_170)] shadow-2xl">
          <div className="flex items-center gap-1.5 border-b border-white/5 px-4 py-3">
            <span className="size-2.5 rounded-full bg-forged/70" /><span className="size-2.5 rounded-full bg-naira/70" /><span className="size-2.5 rounded-full bg-verified/70" />
            <span className="ml-3 font-mono text-[11px] text-white/40">milestone.rs</span>
          </div>
          <pre className="overflow-x-auto p-5 font-mono text-[12.5px] leading-relaxed text-white/85"><code>{RUST}</code></pre>
        </motion.div>
      </div>
    </section>
  );
}

/* ---------- Who it's for ---------- */

export function Audience() {
  const a = [
    { icon: Smartphone, t: "P2P platforms and OTC desks", d: "Open an order with one call; get a signed webhook when the naira really arrived. No screenshot appeals, and an alert can't pay twice on any platform." },
    { icon: Fingerprint, t: "Traders on any platform", d: "Paid or got paid? Prove the bank's alert in your browser and send one receipt link instead of a screenshot." },
    { icon: Clock, t: "Merchants", d: "Teller watches your alerts and proves them in seconds, for every platform you trade on. Stop staring at screenshots at 2am." },
  ];
  return (
    <section className="mx-auto max-w-7xl px-4 py-12 sm:px-6">
      <div className="grid gap-5 md:grid-cols-3">
        {a.map((x, i) => (
          <motion.div key={x.t} {...fadeUp} transition={{ ...fadeUp.transition, delay: i * 0.1 }} className="rounded-3xl border border-border/70 p-6">
            <x.icon className="size-6 text-naira" />
            <p className="mt-4 font-display text-xl font-semibold">{x.t}</p>
            <p className="mt-1 text-sm text-muted-foreground">{x.d}</p>
          </motion.div>
        ))}
      </div>
    </section>
  );
}

/* ---------- CTA ---------- */

export function FinalCta() {
  return (
    <section className="mx-auto max-w-7xl px-4 py-24 sm:px-6">
      <motion.div {...fadeUp} className="relative overflow-hidden rounded-[2rem] border border-verified/25 bg-card px-6 py-16 text-center sm:px-16">
        <div className="bg-grid absolute inset-0 opacity-60" />
        <div className="absolute left-1/2 top-0 h-64 w-[36rem] -translate-x-1/2 rounded-full bg-verified/20 blur-3xl" />
        <div className="relative">
          <h2 className="font-display text-4xl font-semibold leading-[1.05] sm:text-6xl">Watch two platforms use it.<br /><span className="text-gradient">No Nigerian bank needed.</span></h2>
          <p className="mx-auto mt-5 max-w-xl text-muted-foreground sm:text-lg">
            Two fictional platforms, a forged alert rejected, a real TestBank alert proven by the merchant&apos;s Teller, a signed webhook, and the same alert refused on the second platform. Live on testnet.
            TestBank is a fictional bank with a real DKIM key in the on-chain registry.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Button asChild size="lg" className="gap-2 px-6"><Link href="/platforms">See it on two platforms <ArrowRight /></Link></Button>
            <Button asChild size="lg" variant="outline" className="px-6"><Link href="/verify">Verify an alert</Link></Button>
          </div>
        </div>
      </motion.div>
    </section>
  );
}
