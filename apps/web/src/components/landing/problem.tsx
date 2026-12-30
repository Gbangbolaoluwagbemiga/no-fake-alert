"use client";

import { useRef } from "react";
import { motion, useReducedMotion, useScroll, useTransform } from "motion/react";
import DEMO from "@/lib/demo-alert.json";
import { Reveal, Roll } from "./scroll";
import { SealMark } from "./seal";

/** What traders accept as proof today. Each is crossed out as it scrolls past, which leaves the one we use. */
const WEAK = [
  { t: "A screenshot", d: "Anyone can edit the amount, or fake the whole picture." },
  { t: "A text message", d: "The sender's name can be spoofed to match the bank's." },
  { t: "“I don’t see it yet”", d: "The money arrived, and the seller won't say so." },
];
const SIGNATURE = /b=([A-Za-z0-9+/=]{40,})/.exec(DEMO.eml)![1]!;
const TYPE = "font-display text-[1.6rem] font-medium leading-tight sm:text-4xl";
const ROW = "grid items-center gap-x-10 gap-y-2 border-b py-6 sm:py-7 lg:grid-cols-[2fr_1fr]";

function Weak({ t, d }: { t: string; d: string }) {
  const ref = useRef<HTMLLIElement>(null);
  const still = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: ref, offset: ["center 78%", "center 48%"] });
  const scaleX = useTransform(scrollYProgress, [0, 1], still ? [1, 1] : [0, 1]);
  return (
    <li ref={ref} className={ROW}>
      <span className={TYPE}><span className="relative inline-block">{t}<motion.span aria-hidden style={{ scaleX }} className="absolute -inset-x-2 top-[54%] h-[0.09em] origin-left bg-forged" /></span></span>
      <span className="max-w-md text-pretty text-base text-muted-foreground sm:text-lg">{d}</span>
    </li>
  );
}

export function Problem() {
  return (
    <section className="mx-auto max-w-7xl px-4 pb-8 pt-24 sm:px-6 lg:pt-32">
      <Reveal><h2 className="max-w-[13em] text-balance font-display text-[1.9rem] font-medium leading-[1.08] sm:text-[2.75rem]">Today, proof of payment is easy to fake</h2></Reveal>
      <ul className="mt-10 border-t sm:mt-14">
        {WEAK.map((w) => <Weak key={w.t} {...w} />)}
        <li className={ROW}>
          <span className="flex items-center gap-4 sm:gap-5"><Roll className="size-12 sm:size-14" turn={320}><SealMark seed={SIGNATURE} className="w-full" /></Roll><span className={`${TYPE} text-verified`}>The bank&apos;s signed email</span></span>
          <span className="max-w-md text-pretty text-base text-muted-foreground sm:text-lg">Change one character and the signature breaks. This is what we prove.</span>
        </li>
      </ul>
    </section>
  );
}
