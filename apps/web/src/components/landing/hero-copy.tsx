"use client";

import { motion } from "motion/react";
import { ShieldCheck } from "lucide-react";

const WORDS = ["Fake", "alerts", "end", "here."];

export function HeroCopy() {
  return (
    <div>
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        className="mb-6 inline-flex items-center gap-2 rounded-full border border-verified/25 bg-verified/8 py-1 pl-1 pr-3 text-xs"
      >
        <span className="rounded-full bg-verified px-2 py-0.5 font-semibold text-primary-foreground">New</span>
        <span className="text-muted-foreground">Zero-knowledge proofs of bank emails, verified on Stellar</span>
      </motion.div>
      <h1 className="font-display text-[3.4rem] font-semibold leading-[0.92] sm:text-7xl lg:text-[5.6rem]">
        {WORDS.map((w, i) => (
          <motion.span
            key={w}
            initial={{ opacity: 0, y: 40, filter: "blur(8px)" }}
            animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
            transition={{ delay: 0.1 + i * 0.09, duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
            className={`mr-[0.22em] inline-block ${i === 3 ? "text-gradient" : ""}`}
          >
            {w}
          </motion.span>
        ))}
      </h1>
      <motion.p
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.55, duration: 0.7 }}
        className="mt-7 max-w-xl text-pretty text-lg leading-relaxed text-muted-foreground sm:text-xl"
      >
        USDC is released only when a zero-knowledge proof of the bank&apos;s own signed alert email checks out on Stellar.
        No screenshots, no spoofed SMS, no shared bank logins.
      </motion.p>
      <motion.ul
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.8 }}
        className="mt-6 flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted-foreground"
      >
        {["Passkey sign-in, no seed phrase", "Fees sponsored", "Email never leaves your device"].map((t) => (
          <li key={t} className="flex items-center gap-1.5"><ShieldCheck className="size-4 text-verified" /> {t}</li>
        ))}
      </motion.ul>
    </div>
  );
}
