import type { Metadata } from "next";
import { VerifyView } from "@/components/app/verify-view";

export const metadata: Metadata = {
  title: "Verify an alert",
  description: "Prove a bank alert is real in your browser and share a receipt link anyone can check on Stellar. For traders on any P2P platform.",
};

export default function VerifyPage() {
  return <VerifyView />;
}
