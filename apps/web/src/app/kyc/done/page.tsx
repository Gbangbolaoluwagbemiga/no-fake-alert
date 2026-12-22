import type { Metadata } from "next";
import { Suspense } from "react";
import { KycDone } from "@/components/app/kyc-done";

export const metadata: Metadata = { title: "ID check", robots: { index: false } };

export default function KycDonePage() {
  return <Suspense><KycDone /></Suspense>;
}
