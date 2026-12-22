import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { GithubIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { HeroAlerts } from "@/components/landing/hero-alerts";
import { LiveStats } from "@/components/landing/live-stats";
import { Audience, Developers, FinalCta, ForPlatforms, ForTraders, HowItWorks, Problem, ProvenPrivate, ThreatWall } from "@/components/landing/sections";
import { HeroCopy } from "@/components/landing/hero-copy";
import { RealBankProof } from "@/components/landing/real-bank-proof";
import { REPO_URL } from "@/lib/config";

export default function Home() {
  return (
    <>
      <section className="relative overflow-hidden">
        <div className="bg-aurora absolute inset-0 -z-10" />
        <div className="bg-grid absolute inset-0 -z-10" />
        <div className="mx-auto grid max-w-7xl items-center gap-14 px-4 pb-16 pt-14 sm:px-6 md:pt-20 lg:grid-cols-[1.05fr_1fr] lg:pb-24">
          <div>
            <HeroCopy />
            <div className="mt-9 flex flex-wrap gap-3">
              <Button asChild size="lg" className="gap-2 px-6 text-base">
                <Link href="/platforms">For platforms: see it work <ArrowRight /></Link>
              </Button>
              <Button asChild size="lg" variant="outline" className="px-6 text-base">
                <Link href="/verify">Verify an alert</Link>
              </Button>
              <Button asChild size="lg" variant="ghost" className="gap-2">
                <a href={REPO_URL} target="_blank" rel="noreferrer"><GithubIcon className="size-4" /> Source</a>
              </Button>
            </div>
          </div>
          <HeroAlerts />
        </div>
        <div className="mx-auto max-w-7xl px-4 pb-8 sm:px-6">
          <LiveStats />
        </div>
      </section>
      <Problem />
      <HowItWorks />
      <RealBankProof />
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
