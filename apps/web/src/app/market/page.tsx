import type { Metadata } from "next";
import { MarketView } from "@/components/app/market-view";
import { BothProofs } from "@/components/landing/sections";

export const metadata: Metadata = { title: "Market (reference app)", description: "NFA's reference app: buy or sell USDC with escrow, both proofs and bonded disputes." };

export default function MarketPage() {
  return (
    <>
      <MarketView />
      <BothProofs />
    </>
  );
}
