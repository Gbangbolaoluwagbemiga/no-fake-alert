"use client";

import { useState } from "react";
import Link from "next/link";
import { motion } from "motion/react";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { THREATS } from "@/lib/threats";
import { cn } from "@/lib/utils";
import { Reveal } from "./scroll";

const H2 = "text-balance font-display text-[1.9rem] font-medium leading-[1.08] sm:text-[2.75rem]";

const CODE = {
  typescript: `import { orderIdFor, openOrder, verifyWebhook } from "@nofakealert/sdk";

// Open an order for a bank transfer
const orderId = await orderIdFor("order-8812");
const { order } = await openOrder({ signer }, {
  orderId, bankId: "TESTBANK",
  recipientLast4: 1234, amountKobo: 5_000_000n,
});

// The payment was proven on Stellar
if (await verifyWebhook(secret, rawBody, req.headers["nfa-signature"])) {
  releaseEscrow("order-8812");
}`,
  rust: `// Inside your own Soroban contract
let facts = verify_naira_payment(&env, &verifier, &registry,
    &circuit, &proof, &inputs, &Expected {
        bank_id, kind: AlertKind::Credit,
        amount_kobo: 5_019_000,
        not_before: milestone.created_at,
        recipient_email_hash: Some(hash),
        ..
    })?;

token.transfer(&contract, &freelancer, &amount);`,
  mcp: `{
  "mcpServers": {
    "no-fake-alert": {
      "command": "pnpm",
      "args": ["--silent", "--dir", "/path/to/no-fake-alert",
               "--filter", "@nofakealert/mcp", "start"]
    }
  }
}

// Then ask: "Has this order been paid?"`,
};

export function Build() {
  return (
    <section id="platforms" className="mx-auto max-w-7xl scroll-mt-20 px-4 py-20 sm:px-6">
      <div className="grid items-start gap-x-16 gap-y-10 lg:grid-cols-[0.8fr_1fr]">
        <div>
          <Reveal><h2 className={H2}>One call to accept a bank transfer</h2></Reveal>
          <p className="mt-6 max-w-md text-pretty text-lg leading-relaxed text-muted-foreground">Add proof of payment to an exchange, an escrow, a marketplace or your own contract. You keep your users and your funds. We answer one question: did the money arrive?</p>
          <Button asChild variant="outline" size="lg" className="mt-8 h-12 gap-2 px-6 text-base"><Link href="/developers">Read the docs <ArrowRight /></Link></Button>
          <p className="mt-6 max-w-md text-sm text-muted-foreground">Testnet preview. No platform has integrated yet; the two in the demo are fictional.</p>
        </div>
        <Tabs defaultValue="typescript" className="min-w-0 gap-0 overflow-hidden rounded-md bg-[oklch(0.17_0.014_170)] ring-1 ring-white/10">
          <TabsList className="!h-14 w-full justify-start gap-1 rounded-none border-b border-white/10 bg-transparent px-3">
            {(["typescript", "rust", "mcp"] as const).map((k) => (
              <TabsTrigger key={k} value={k} className="!h-11 flex-none px-2.5 sm:px-3 text-white/75 hover:text-white data-[state=active]:bg-white/12 data-[state=active]:text-white dark:text-white/75 dark:data-[state=active]:bg-white/12 dark:data-[state=active]:text-white">{{ typescript: "TypeScript", rust: "Rust", mcp: "AI agents" }[k]}</TabsTrigger>
            ))}
          </TabsList>
          {(Object.keys(CODE) as Array<keyof typeof CODE>).map((k) => (
            <TabsContent key={k} value={k} className="mt-0"><pre tabIndex={0} role="region" aria-label={`${k} example`} className="min-h-[340px] overflow-x-auto p-6 font-mono text-[13px] leading-[1.75] text-white/90"><code>{CODE[k]}</code></pre></TabsContent>
          ))}
        </Tabs>
      </div>
    </section>
  );
}

const APPS = [
  { href: "/platforms", t: "Exchange payments", d: "Two demo platforms take bank transfers. A forged alert is refused, a real one pays, and it can't be used twice." },
  { href: "/verify", t: "Shareable receipts", d: "Prove an alert in your browser and send a link. Whoever opens it checks the proof on Stellar themselves." },
  { href: "/market", t: "USDC market", d: "Escrow that releases on proof, with payer protection and bonded disputes." },
  { href: "/fund", t: "Match funding", d: "A donor's USDC unlocks when a school proves its bank donation arrived." },
];

export function Apps() {
  return (
    <section className="mx-auto max-w-7xl px-4 py-20 sm:px-6">
      <Reveal><h2 className={cn(H2, "max-w-[12em]")}>Four apps already run on it</h2></Reveal>
      <ul className="mt-12 border-t">
        {APPS.map((a) => (
          <li key={a.href} className="border-b">
            <Link href={a.href} className="group grid items-baseline gap-x-8 gap-y-2 py-7 transition-colors hover:text-verified sm:grid-cols-[1fr_1.2fr_auto]">
              <span className="font-display text-xl font-medium sm:text-2xl">{a.t}</span>
              <span className="text-pretty text-muted-foreground">{a.d}</span>
              <ArrowUpRight aria-hidden className="hidden size-6 self-center transition-transform group-hover:-translate-y-1 group-hover:translate-x-1 sm:block" />
            </Link>
          </li>
        ))}
      </ul>
      <p className="mt-5 text-sm text-muted-foreground">All four are ours, on Stellar testnet.</p>
    </section>
  );
}

const BANKS = [["GTBank", "Money in", "Real transfers proven"], ["Opay", "Money out", "Real transfers proven"], ["Zenith", "Money in", "Beta"], ["TestBank", "Both ways", "Fictional, for trying it"]];

export function Reach() {
  return (
    <section className="mx-auto max-w-7xl px-4 py-20 sm:px-6">
      <div className="grid gap-x-16 gap-y-10 lg:grid-cols-2">
        <div>
          <Reveal><h2 className={H2}>Naira first. The method isn&apos;t tied to one country.</h2></Reveal>
          <p className="mt-6 max-w-lg text-pretty text-lg leading-relaxed text-muted-foreground">We started in Nigeria, where faked payment alerts are a daily problem for peer-to-peer traders. DKIM is a worldwide email standard, so a bank elsewhere can be added the same way: check how it signs its alerts, write a template, and register its key.</p>
          <Link href="/banks" className="mt-4 inline-flex items-center gap-2 py-2.5 font-medium underline underline-offset-4 hover:text-verified">See every bank we&apos;ve checked <ArrowRight className="size-4" /></Link>
        </div>
        <table className="w-full self-end text-left">
          <caption className="sr-only">Banks and alerts supported on testnet</caption>
          <thead><tr className="border-b text-sm text-muted-foreground"><th className="pb-3 font-normal">Bank</th><th className="pb-3 font-normal">Alert</th><th className="pb-3 font-normal">Status</th></tr></thead>
          <tbody>{BANKS.map(([b, k, s]) => <tr key={b} className="border-b"><td className="py-4 pr-3 font-display text-lg font-medium sm:text-xl">{b}</td><td className="py-4 pr-3 text-muted-foreground">{k}</td><td className="py-4">{s}</td></tr>)}</tbody>
        </table>
      </div>
    </section>
  );
}

export function Security() {
  const tested = THREATS.filter((t) => t.status === "tested").length;
  const [open, setOpen] = useState("T3");
  const now = THREATS.find((t) => t.id === open)!;
  return (
    <section className="mx-auto max-w-7xl px-4 py-20 sm:px-6">
      <div className="grid gap-x-16 gap-y-10 lg:grid-cols-[1fr_1.1fr]">
        <div>
          <Reveal><h2 className={H2}>{THREATS.length} attacks mapped. {tested} tested.</h2></Reveal>
          <p className="mt-6 max-w-lg text-pretty text-lg leading-relaxed text-muted-foreground">Choose a square to see the attack and what stops it. One has no defence in code: a bank recalling a payment after it was proven. Tests aren&apos;t an audit, and the zero-knowledge verifier is new and unaudited.</p>
        </div>
        <div className="lg:pt-3">
          <div data-testid="threat" className="min-h-[9.5rem] border-t-2 border-foreground pb-6 pt-4 sm:min-h-[8.5rem]">
            <p className="font-display text-2xl font-medium">{now.attack}</p>
            <p className="mt-2 text-pretty text-muted-foreground"><span className={cn("font-medium", now.status === "tested" ? "text-verified" : "text-naira")}>{now.id}, {now.status === "tested" ? "tested" : "no defence in code"}.</span> {now.defence}</p>
          </div>
          <div className="flex flex-wrap content-start gap-1.5">
            {THREATS.map((t, i) => (
              <motion.button key={t.id} type="button" aria-label={`${t.id}: ${t.attack}`} aria-pressed={t.id === open}
                initial={{ scale: 0.3 }} whileInView={{ scale: 1 }} viewport={{ once: true, margin: "0px 0px -8% 0px" }} transition={{ duration: 0.45, delay: (i % 11) * 0.03, ease: [0.16, 1, 0.3, 1] }}
                onClick={() => setOpen(t.id)} onFocus={() => setOpen(t.id)} onPointerEnter={(e) => { if (e.pointerType === "mouse") setOpen(t.id); }}
                className={cn("flex size-11 items-center justify-center rounded-sm font-mono text-[11px] transition-colors sm:size-12",
                  t.status === "tested" ? "bg-verified/15 text-foreground" : "bg-naira/20 text-foreground ring-1 ring-naira", t.id === open && (t.status === "tested" ? "bg-verified text-primary-foreground" : "bg-naira/50"))}>{t.id}</motion.button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
