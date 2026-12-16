import type { Metadata } from "next";
import { DevelopersView } from "@/components/app/info-pages";

export const metadata: Metadata = { title: "Developers" };

export default function Page() {
  return <DevelopersView />;
}
