import { Hero } from "@/components/landing/hero";
import { LiveStats } from "@/components/landing/live-stats";
import { Problem } from "@/components/landing/problem";
import { Story } from "@/components/landing/story";
import { RealBankProof } from "@/components/landing/real-bank-proof";
import { Apps, Build, Reach, Security } from "@/components/landing/build";
import { Closing } from "@/components/landing/closing";

export default function Home() {
  return (
    <>
      <Hero />
      <LiveStats />
      <Problem />
      <Story />
      <RealBankProof />
      <Build />
      <Apps />
      <Reach />
      <Security />
      <Closing />
    </>
  );
}
