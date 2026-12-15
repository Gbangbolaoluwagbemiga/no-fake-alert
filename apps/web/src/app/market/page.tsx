import type { Metadata } from "next";
import { MarketView } from "@/components/app/market-view";

export const metadata: Metadata = { title: "Market", description: "Buy USDC from merchants whose payments are verified by bank-alert proofs." };

export default function MarketPage() {
  return <MarketView />;
}
