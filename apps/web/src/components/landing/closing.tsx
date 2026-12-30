import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import EVIDENCE from "../../../../../deployments/real-bank-evidence.json";
import { Reveal, Roll } from "./scroll";
import { LiveSeal } from "./seal";

/** The last call to action, beside the seal of our first real bank proof. */
export function Closing() {
  return (
    <section className="mx-auto grid max-w-7xl items-center gap-x-10 gap-y-14 px-4 py-20 sm:px-6 md:grid-cols-2 lg:py-28">
      <div>
        <Reveal><h2 className="text-balance font-display text-4xl font-medium leading-[1.02] sm:text-5xl xl:text-[3.5rem]">Watch a payment get proven</h2></Reveal>
        <p className="mt-6 max-w-md text-pretty text-lg text-muted-foreground">Pay with TestBank, try a forged alert, and see Stellar settle the real one. No wallet or bank account needed.</p>
        <div className="mt-9 flex flex-wrap gap-3">
          <Button asChild size="lg" className="h-12 gap-2 px-5 text-base sm:px-6"><Link href="/platforms">Try the live demo <ArrowRight /></Link></Button>
          <Button asChild size="lg" variant="outline" className="h-12 px-5 text-base sm:px-6"><Link href="/verify">Verify an alert</Link></Button>
        </div>
      </div>
      <figure className="mx-auto w-full max-w-[340px] md:max-w-[560px]">
        <Roll turn={90}><LiveSeal seed={EVIDENCE.transfers[0]!.proofs[0]!.tx} broken={false} className="w-full" /></Roll>
        <figcaption className="mt-3 text-center text-sm text-muted-foreground">The seal of our first real bank proof</figcaption>
      </figure>
    </section>
  );
}
