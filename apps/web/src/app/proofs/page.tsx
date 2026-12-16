import type { Metadata } from "next";
import { ProofsView } from "@/components/app/info-pages";

export const metadata: Metadata = { title: "Proof explorer" };

export default function Page() {
  return <ProofsView />;
}
