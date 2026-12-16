import type { Metadata } from "next";
import { FundView } from "@/components/app/fund-view";

export const metadata: Metadata = { title: "Naira Match Fund: built on No Fake Alert" };

export default function Page() {
  return <FundView />;
}
