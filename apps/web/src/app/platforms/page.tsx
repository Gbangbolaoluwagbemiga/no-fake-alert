import type { Metadata } from "next";
import { PlatformsView } from "@/components/app/platforms-view";

export const metadata: Metadata = { title: "Proof of payment for every P2P platform" };

export default function Page() {
  return <PlatformsView />;
}
