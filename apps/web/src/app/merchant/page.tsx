import type { Metadata } from "next";
import { MerchantView } from "@/components/app/merchant-view";

export const metadata: Metadata = { title: "Merchant", description: "Post USDC ads and let bank-alert proofs release your trades." };

export default function MerchantPage() {
  return <MerchantView />;
}
