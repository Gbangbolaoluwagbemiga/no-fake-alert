"use client";

import { useState } from "react";
import { motion } from "motion/react";
import { Check } from "lucide-react";
import DEMO from "@/lib/demo-alert.json";
import { cn } from "@/lib/utils";
import { Reveal } from "./scroll";
import { SealMark } from "./seal";

/** One email, followed from the bank to Stellar. The picture stays put while the three steps scroll past it. */
const STEPS = [
  { t: "The bank signs the email", d: "Bank mail servers sign their email with DKIM, the standard used worldwide to stop forged mail. Change one character and the signature no longer matches." },
  { t: "A proof is made from it", d: "A Noir circuit checks that signature and reveals only what the payment needs: the amount, who was paid, when, and a few hashes. The rest of the email is never published." },
  { t: "Stellar settles on it", d: "A Soroban contract verifies the proof, checks the bank's key against an on-chain registry, and marks the alert as spent. The same alert can't pay twice, on any platform that uses it." },
];
const SIGNATURE = /b=([A-Za-z0-9+/=]{40,})/.exec(DEMO.eml)![1]!;

/** `keep` marks what the proof reveals; everything else is blacked out in step 2. */
const LINES: Array<{ k: string; v: string; keep?: boolean; signature?: boolean }> = [
  { k: "DKIM", v: `${SIGNATURE.slice(0, 18)}…`, signature: true },
  { k: "From", v: "alerts@testbank.nfa", keep: true },
  { k: "To", v: "merchant@example.com" },
  { k: "Date", v: "30 Dec 2026, 14:32", keep: true },
  { k: "Amount", v: "NGN 500,000.00", keep: true },
  { k: "Account", v: "****3456", keep: true },
  { k: "Sender", v: "ADA OKAFOR" },
  { k: "Message", v: "Dear Customer, TestBank…" },
];
const CHECKS = ["Proof verified", "Bank key found in the registry", "Alert not used before", "Order marked paid"];

function Sheet({ stage }: { stage: number }) {
  return (
    <div className="relative mx-auto h-[410px] w-full max-w-[460px]">
      <motion.div initial={false} animate={stage === 2 ? { y: -14, scale: 0.94, opacity: 0.22 } : { y: 0, scale: 1, opacity: 1 }} transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
        aria-hidden={stage === 2} className="absolute inset-0 rounded-md bg-[oklch(0.985_0.004_160)] p-5 text-[oklch(0.2_0.02_165)] ring-1 ring-black/10 sm:p-8">
        <p className={cn("mb-6 font-display text-xl font-semibold", stage === 2 && "invisible")}>{stage === 1 ? "What the proof reveals" : "The bank's email"}</p>
        <dl className={cn("space-y-3.5 text-sm sm:text-[15px]", stage === 2 && "invisible")}>
          {LINES.map((l, i) => (
            <div key={l.k} className="flex items-center gap-3 sm:gap-4">
              <dt className="w-16 shrink-0 text-[13px] text-[oklch(0.45_0.02_165)]">{l.k}</dt>
              <dd className={cn("relative min-w-0 truncate px-1 font-medium", l.signature && "font-mono text-[13px]", l.signature && stage === 0 && "bg-[oklch(0.88_0.13_158)]")}>
                {l.v}
                {!l.keep && <motion.span initial={false} animate={{ scaleX: stage >= 1 ? 1 : 0 }} transition={{ duration: 0.45, delay: stage >= 1 ? i * 0.05 : 0, ease: [0.65, 0, 0.35, 1] }} className="absolute inset-0 origin-left bg-[oklch(0.2_0.02_165)]" />}
              </dd>
            </div>
          ))}
        </dl>
      </motion.div>
      <motion.div initial={false} animate={stage === 2 ? { opacity: 1, y: 0 } : { opacity: 0, y: 50 }} transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
        aria-hidden={stage !== 2} className="absolute inset-x-0 bottom-0 top-10 flex flex-col rounded-md border border-verified/40 bg-card p-5 sm:p-8">
        <div className="flex items-center gap-4 sm:gap-5">
          <SealMark seed={SIGNATURE} className="size-20 shrink-0 sm:size-28" />
          <div><p className="whitespace-nowrap font-display text-xl font-semibold tabular sm:text-2xl">NGN 500,000.00</p><p className="mt-1 text-sm text-muted-foreground">An example payment, proven</p></div>
        </div>
        <ul className="mt-auto divide-y divide-border">
          {CHECKS.map((c, i) => (
            <motion.li key={c} initial={false} animate={{ opacity: stage === 2 ? 1 : 0 }} transition={{ delay: stage === 2 ? 0.3 + i * 0.16 : 0 }} className="flex items-center gap-3 py-3"><Check className="size-4 text-verified" /> {c}</motion.li>
          ))}
        </ul>
      </motion.div>
    </div>
  );
}

/** On a phone each step has its own sheet, which changes from the step before as it comes into view. */
function PhoneSheet({ stage }: { stage: number }) {
  const [now, setNow] = useState(Math.max(0, stage - 1));
  return <motion.div onViewportEnter={() => setNow(stage)} viewport={{ once: true, amount: 0.6 }}><Sheet stage={now} /></motion.div>;
}

export function Story() {
  const [stage, setStage] = useState(0);
  return (
    <section id="how" className="mx-auto max-w-7xl scroll-mt-20 px-4 py-24 sm:px-6 lg:pb-0">
      <Reveal><h2 className="max-w-[14em] text-balance font-display text-[1.9rem] font-medium leading-[1.08] sm:text-[2.75rem]">From a bank&apos;s email to an on-chain fact</h2></Reveal>
      <div className="mt-14 grid gap-x-16 lg:mt-0 lg:grid-cols-2">
        <ol className="space-y-20 lg:space-y-0">
          {STEPS.map((s, i) => (
            <motion.li key={s.t} onViewportEnter={() => setStage(i)} viewport={{ margin: "-49% 0px -49% 0px" }} className="lg:flex lg:min-h-[62vh] lg:flex-col lg:justify-center">
              <div>
                <p className="font-mono text-sm text-verified">{i + 1} of 3</p>
                <h3 className="mt-3 font-display text-2xl font-medium sm:text-3xl">{s.t}</h3>
                <p className="mt-4 max-w-md text-pretty text-lg leading-relaxed text-muted-foreground">{s.d}</p>
              </div>
              <div className="mt-8 lg:hidden"><PhoneSheet stage={i} /></div>
            </motion.li>
          ))}
        </ol>
        <div className="hidden lg:block"><div className="sticky top-16 flex h-[calc(100vh-4rem)] items-center"><Sheet stage={stage} /></div></div>
      </div>
    </section>
  );
}
