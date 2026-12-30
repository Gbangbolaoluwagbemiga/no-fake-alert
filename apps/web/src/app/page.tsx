import Link from "next/link";
import { ArrowRight, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SpotTheFake } from "@/components/landing/spot-the-fake";
import { LiveStats } from "@/components/landing/live-stats";
import { Audience, Developers, FinalCta, ForPlatforms, ForTraders, HowItWorks, Problem, ProvenPrivate, ThreatWall } from "@/components/landing/sections";
import { HeroCopy } from "@/components/landing/hero-copy";
import { RealBankProof } from "@/components/landing/real-bank-proof";
import { VIDEO_URL } from "@/lib/config";

export default function Home() {
  return (
    <>
      <section className="relative overflow-hidden">
        <div className="bg-aurora absolute inset-0 -z-10" />
        <div className="bg-grid absolute inset-0 -z-10" />
        <div className="mx-auto grid max-w-7xl gap-x-14 gap-y-8 px-4 pb-14 pt-8 sm:px-6 md:pt-16 lg:grid-cols-[1.05fr_1fr] lg:grid-rows-[auto_1fr] lg:pb-20">
          <HeroCopy />
          <div className="lg:row-span-2 lg:self-center"><SpotTheFake /></div>
          <div className="flex flex-wrap items-start gap-3">
            <Button asChild size="lg" className="gap-2 px-6 text-base">
              <Link href="/platforms">Try the live demo <ArrowRight /></Link>
            </Button>
            <Button asChild size="lg" variant="outline" className="px-6 text-base">
              <a href="#real-bank">Real bank proofs</a>
            </Button>
            <Button asChild size="lg" variant="ghost" className="gap-2">
              <a href={VIDEO_URL} target="_blank" rel="noreferrer"><Play className="size-4" /> Watch the video</a>
            </Button>
          </div>
        </div>
        <div className="mx-auto max-w-7xl px-4 pb-8 sm:px-6">
          <LiveStats />
        </div>
      </section>
      <RealBankProof />
      <Problem />
      <HowItWorks />
      <ForPlatforms />
      <ForTraders />
      <Audience />
      <ProvenPrivate />
      <ThreatWall />
      <Developers />
      <FinalCta />
    </>
  );
}
