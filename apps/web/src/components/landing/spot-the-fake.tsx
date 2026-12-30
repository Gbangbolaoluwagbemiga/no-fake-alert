"use client";

import { useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import { ArrowRight, BadgeCheck, Loader2, RotateCcw, ShieldX } from "lucide-react";
import { Button } from "@/components/ui/button";
import ALERTS from "@/lib/challenge-alerts.json";
import { cn } from "@/lib/utils";

/**
 * Two TestBank emails that read the same (scripts/challenge-alerts.ts). Which one is forged isn't
 * written anywhere here: the browser checks both signatures, and that result decides the stamps.
 */
type Phase = "asking" | "checking" | "answered" | "failed";

const field = (eml: string, re: RegExp) => re.exec(eml)?.[1] ?? "";
const view = (eml: string) => ({
  amount: `₦${field(eml, /NGN ([\d,.]+\d)/)}`,
  account: field(eml, /to (\*{4}\d{4})/),
  sender: field(eml, /from ([A-Z ]+);/),
  narration: field(eml, /narr: (\S+)/),
  time: field(eml, /^Date: .* (\d\d:\d\d):\d\d/m),
});

const draw = (): [number, number] => (Math.random() < 0.5 ? [0, 1] : [1, 0]);

export function SpotTheFake() {
  // The order is drawn when the visitor answers, not on load, so the server and browser render the same page.
  const [order, setOrder] = useState<[number, number]>([0, 1]);
  const [phase, setPhase] = useState<Phase>("asking");
  const [picked, setPicked] = useState<number | null>(null);
  const [genuine, setGenuine] = useState<[boolean, boolean]>([false, false]);

  const check = async (slot: number | null) => {
    const drawn = draw();
    setOrder(drawn); setPicked(slot); setPhase("checking");
    try {
      const [{ verifyDkimInBrowser }, pem] = await Promise.all([
        import("@/lib/dkim"),
        fetch("/circuits/testbank-nfa2026.pem").then((r) => { if (!r.ok) throw new Error("key"); return r.text(); }),
        new Promise((r) => setTimeout(r, 900)),
      ]);
      const [a, b] = await Promise.all(drawn.map((i) => verifyDkimInBrowser(ALERTS[i]!, pem, "alerts.testbank.nfa")));
      setGenuine([a!.ok, b!.ok]); setPhase("answered");
    } catch { setPhase("failed"); }
  };

  const answered = phase === "answered";
  const right = picked !== null && genuine[picked];
  return (
    <section aria-labelledby="spot-title" data-testid="spot-the-fake" className="relative mx-auto w-full max-w-[560px]">
      <div className="absolute -inset-10 -z-10 rounded-full bg-verified/10 blur-3xl" />
      <h2 id="spot-title" className="font-display text-xl font-semibold sm:text-2xl">One of these is forged. Which do you trust?</h2>
      <p className="mb-3 mt-1 text-sm text-muted-foreground">Made-up alerts from TestBank, our fictional bank.</p>
      <div className="grid grid-cols-2 gap-3 sm:gap-4">
        {([0, 1] as const).map((slot) => (
          <AlertCard key={slot} name={slot === 0 ? "A" : "B"} eml={ALERTS[order[slot]]!} verdict={answered ? genuine[slot] : null} checking={phase === "checking"} picked={picked === slot} onPick={() => void check(slot)} />
        ))}
      </div>

      <div aria-live="polite" className="mt-4 min-h-[132px]">
        <AnimatePresence mode="wait">
          {answered ? (
            <motion.div key="answer" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="rounded-2xl border border-verified/30 bg-card/80 p-4">
              <p className="font-display text-lg font-semibold">
                {picked === null ? "They look identical." : right ? "Right, but it was a coin toss: they look identical." : "That one was forged. You'd have handed over the goods."}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                You shouldn&apos;t have to guess. Your browser just checked the bank&apos;s signature on both. The forged one was signed for ₦500, then edited. No Fake Alert turns the genuine one into a proof that Stellar can check.
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button asChild size="sm"><Link href="/platforms">See it paid on Stellar <ArrowRight /></Link></Button>
                <Button variant="ghost" size="sm" onClick={() => { setPhase("asking"); setPicked(null); }}><RotateCcw /> Again</Button>
              </div>
            </motion.div>
          ) : (
            <motion.div key="ask" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm text-muted-foreground">
              {phase === "checking" ? (
                <span className="flex items-center gap-2"><Loader2 className="size-4 animate-spin" /> Checking the bank&apos;s signature on both…</span>
              ) : (
                <>
                  <span>{phase === "failed" ? "The check couldn't load. Please try again." : "Pick one, or see the answer."}</span>
                  <Button variant="ghost" size="sm" onClick={() => void check(null)}>Skip, show me</Button>
                </>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </section>
  );
}

function AlertCard({ name, eml, verdict, checking, picked, onPick }: { name: string; eml: string; verdict: boolean | null; checking: boolean; picked: boolean; onPick: () => void }) {
  const a = view(eml);
  return (
    <motion.div
      animate={verdict === null ? { rotate: 0, y: 0 } : verdict ? { rotate: 0.6, y: -4 } : { rotate: -1.5, y: 4 }}
      transition={{ type: "spring", bounce: 0.35, duration: 0.7 }}
      className={cn("relative flex flex-col overflow-hidden rounded-2xl border bg-card p-3.5 shadow-2xl shadow-black/20 sm:p-4", verdict === true && "ring-glow border-verified/40", verdict === false && "ring-forged border-forged/40")}
    >
      <div className="mb-3 flex items-center gap-2">
        <div className="flex size-8 items-center justify-center rounded-lg bg-naira/15 font-display text-xs font-bold text-naira">TB</div>
        <div className="leading-tight">
          <p className="text-xs font-semibold">TestBank</p>
          <p className="text-[11px] text-muted-foreground">Alert {name} · {a.time}</p>
        </div>
      </div>
      <p className="text-[11px] font-semibold uppercase tracking-wider text-verified">Credit</p>
      <p className="font-display text-xl font-semibold leading-tight tabular sm:text-3xl">{a.amount}</p>
      <dl className="mb-4 mt-2 space-y-1 text-[11px] text-muted-foreground sm:text-xs">
        <div className="flex justify-between gap-2"><dt>To</dt><dd className="font-mono">{a.account}</dd></div>
        <div className="flex justify-between gap-2"><dt>From</dt><dd className="truncate">{a.sender}</dd></div>
        <div className="flex justify-between gap-2"><dt>Ref</dt><dd className="font-mono">{a.narration}</dd></div>
      </dl>
      {verdict === null ? (
        <Button variant="outline" className="mt-auto w-full" disabled={checking} aria-label={`I trust alert ${name}`} onClick={onPick}>I trust this one</Button>
      ) : (
        <motion.p initial={{ scale: 1.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: "spring", stiffness: 420, damping: 20 }}
          className={cn("mt-auto flex h-9 items-center justify-center gap-1.5 rounded-lg border-2 font-display text-sm font-bold tracking-widest sm:text-base", verdict ? "border-verified text-verified" : "border-forged text-forged")}>
          {verdict ? <BadgeCheck className="size-4" /> : <ShieldX className="size-4" />} {verdict ? "GENUINE" : "FORGED"}
        </motion.p>
      )}
      {verdict !== null && <p className="mt-2 text-center text-[11px] text-muted-foreground">{verdict ? "Signature valid" : "Signature broken"}{picked ? " · your pick" : ""}</p>}
    </motion.div>
  );
}
