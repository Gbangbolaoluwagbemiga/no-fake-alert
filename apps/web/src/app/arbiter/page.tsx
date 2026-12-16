import type { Metadata } from "next";
import { ArbiterView } from "@/components/app/arbiter-view";

export const metadata: Metadata = { title: "Arbiter console" };

export default function Page() {
  return <ArbiterView />;
}
