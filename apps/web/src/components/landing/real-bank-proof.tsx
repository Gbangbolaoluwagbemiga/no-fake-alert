"use client";

import { motion } from "motion/react";
import { ArrowUpRight, Check, Landmark, MailCheck, Cpu } from "lucide-react";
import { txUrl } from "@nofakealert/sdk";
import { NET } from "@/lib/config";
import { SectionHeading } from "./sections";

/**
 * The real-bank evidence (docs/EVIDENCE.md, "Real bank proof"): one real ₦119 transfer into a
 * GTBank account, proven from GTBank's own signed alert. Every claim here links to a tx anyone
 * can open, so nothing is asked to be taken on trust.
 */
export const REAL_GTBANK = {
  orderTx: "ca236c889721dfec6354288ce7e4b1a4ad8aefd09f78be66b9a444d99b3302dd",
  verifyTx: "f48f8dceb49974b2ac54f1904038528e7096034f9030f343bdd76f5c430b4b83",
};

const short = (h: string) => `${h.slice(0, 8)}…${h.slice(-4)}`;

function TxLink({ hash, label }: { hash: string; label: string }) {
  return (
    <a href={txUrl(NET, hash)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono text-xs text-verified underline-offset-4 hover:underline">
      {label} {short(hash)} <ArrowUpRight className="size-3" />
    </a>
  );
}

export function RealBankProof({ heading = true }: { heading?: boolean }) {
  const steps = [
    { icon: Landmark, title: "An order opens on-chain", body: "A platform asks for a GTBank payment. The contract picks the exact amount: ₦119.00.", tx: <TxLink hash={REAL_GTBANK.orderTx} label="order" /> },
    { icon: MailCheck, title: "Real naira moves", body: "₦119 sent from another bank to the GTBank account. GTBank emails its alert, signed with its own key (DKIM, d=gtbank.com)." },
    { icon: Cpu, title: "Proven, then verified on Stellar", body: "Teller proves the alert on a laptop in 8.2 s. The contract checks the proof against GTBank's key in the registry.", tx: <TxLink hash={REAL_GTBANK.verifyTx} label="verified" /> },
  ];
  const facts = [["Bank", "GTBank (key from gtbank.com's public DNS)"], ["Amount", "₦119.00 exactly"], ["Proof", "zero-knowledge, 10,304 bytes"], ["Checked on-chain", "84.4M CPU instructions"]];
  return (
    <section id="real-bank" className="mx-auto max-w-7xl px-4 py-24 sm:px-6">
      {heading && (
        <SectionHeading eyebrow="Real bank · real naira" title="A real GTBank transfer, proven on Stellar.">
          Not TestBank, not a mock: GTBank&apos;s own signed alert for a real transfer, verified by the contract. Open the transactions and check.
        </SectionHeading>
      )}
      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <ol className="grid gap-4 sm:grid-cols-3 lg:grid-cols-1">
          {steps.map((s, i) => (
            <motion.li key={s.title} initial={{ opacity: 0, y: 16 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ delay: i * 0.1 }}
              className="flex gap-4 rounded-3xl border border-border/70 bg-card/50 p-5">
              <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-verified/10 text-verified"><s.icon className="size-5" /></span>
              <div className="space-y-1">
                <p className="font-semibold">{i + 1}. {s.title}</p>
                <p className="text-sm text-muted-foreground">{s.body}</p>
                {s.tx}
              </div>
            </motion.li>
          ))}
        </ol>
        <motion.div initial={{ opacity: 0, y: 16 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} className="ring-glow rounded-3xl border border-verified/30 bg-card/70 p-6">
          <p className="mb-5 flex items-center gap-2 text-sm font-semibold text-verified"><Check className="size-4" /> is_verified = true</p>
          <dl className="space-y-3">
            {facts.map(([k, v]) => (
              <div key={k} className="flex items-baseline justify-between gap-4 border-b border-border/50 pb-3 last:border-0">
                <dt className="text-sm text-muted-foreground">{k}</dt><dd className="text-right font-medium">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-5 text-xs text-muted-foreground">
            Honest note: five real transfers so far, all made by the project&apos;s builder, on testnet. This is the first. The second (₦639) released escrowed USDC in 19 s; the third (₦208) and fourth (₦1,025) were each proven from both sides, Opay&apos;s debit alert and GTBank&apos;s credit alert; the fifth (₦938) paid an order on the platforms page. GTBank signs with a 1024-bit key, weaker than 2048. The email never left the laptop that proved it; the chain holds the proof and its public outputs only.
          </p>
        </motion.div>
      </div>
    </section>
  );
}
