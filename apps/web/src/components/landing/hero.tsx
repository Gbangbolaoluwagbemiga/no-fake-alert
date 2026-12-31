"use client";

import Link from "next/link";
import { motion, useReducedMotion, useScroll, useTransform } from "motion/react";
import { ArrowDown, ArrowRight, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { VIDEO_URL } from "@/lib/config";
import EVIDENCE from "../../../../../deployments/real-bank-evidence.json";
import { LiveAlert } from "./live-alert";

const TRANSFERS = EVIDENCE.transfers.length, PROOFS = EVIDENCE.transfers.reduce((n, t) => n + t.proofs.length, 0);

export function Hero() {
  const still = useReducedMotion();
  const { scrollY } = useScroll();
  const lift = useTransform(scrollY, [0, 800], still ? [0, 0] : [0, -90]);
  return (
    <section className="relative overflow-hidden">
      <div className="mx-auto grid max-w-7xl items-center gap-x-6 gap-y-9 px-4 min-[480px]:max-lg:gap-y-24 pb-20 pt-6 sm:pt-12 sm:px-6 lg:min-h-[min(820px,calc(100svh-4rem))] lg:grid-cols-[1.08fr_1fr] lg:py-16">
        <motion.div style={{ y: lift }} className="relative z-10">
          <p className="mb-3 text-[0.95rem] font-medium text-muted-foreground sm:mb-5 sm:text-lg">You&apos;ve just received 500,000. <span className="text-foreground">Or have you?</span></p>
          <h1 className="max-w-[9.5em] text-balance font-display text-[2.4rem] min-[380px]:text-[2.6rem] font-medium leading-[1] sm:text-6xl lg:max-w-[7em] xl:text-[4.25rem]">Make bank transfers provable.</h1>
          <p className="mt-4 max-w-[30rem] text-pretty text-[0.95rem] leading-relaxed sm:mt-7 sm:text-lg text-muted-foreground">No Fake Alert turns the email a bank already signs into a zero-knowledge proof that a payment arrived. Any Stellar contract can check it. The email is never published.</p>
          <div className="mt-5 flex flex-wrap sm:mt-9 items-center gap-2 sm:gap-3">
            <Button asChild size="lg" className="h-12 gap-2 px-3.5 text-sm min-[380px]:px-4 min-[380px]:text-[15px] sm:px-6 sm:text-base"><Link href="/platforms">Try the live demo <ArrowRight /></Link></Button>
            <Button asChild size="lg" variant="ghost" className="h-12 gap-1.5 px-2 text-sm min-[380px]:text-[15px] sm:px-4 sm:text-base"><a href={VIDEO_URL} target="_blank" rel="noreferrer"><Play className="size-4" /> Watch the video</a></Button>
          </div>
          <a href="#real-bank" className="group mt-2 inline-flex min-h-9 items-center gap-1.5 text-[13px] text-muted-foreground underline-offset-4 hover:text-foreground hover:underline sm:mt-4 sm:text-sm">
            <span>{TRANSFERS} real bank transfers · {PROOFS} proofs verified on Stellar testnet</span> <ArrowDown aria-hidden className="size-3.5 shrink-0 text-verified transition-transform group-hover:translate-y-0.5" />
          </a>
        </motion.div>
        <LiveAlert />
      </div>
    </section>
  );
}
