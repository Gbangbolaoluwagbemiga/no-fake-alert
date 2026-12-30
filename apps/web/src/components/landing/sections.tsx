"use client";

import { motion } from "motion/react";
import { Gavel, ShieldCheck, Zap } from "lucide-react";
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
