import type { Metadata } from "next";
import { BanksView } from "@/components/app/info-pages";

export const metadata: Metadata = { title: "Banks" };

export default function Page() {
  return <BanksView />;
}
