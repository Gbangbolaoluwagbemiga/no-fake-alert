import type { Metadata } from "next";
import { DisputesView } from "@/components/app/arbiter-view";

export const metadata: Metadata = { title: "Dispute centre" };

export default function Page() {
  return <DisputesView />;
}
