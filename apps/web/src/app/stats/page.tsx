import type { Metadata } from "next";
import { StatsView } from "@/components/app/info-pages";

export const metadata: Metadata = { title: "Live stats" };

export default function Page() {
  return <StatsView />;
}
