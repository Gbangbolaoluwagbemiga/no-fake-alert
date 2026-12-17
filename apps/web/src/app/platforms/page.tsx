import type { Metadata } from "next";
import { PlatformsView } from "@/components/app/platforms-view";

export const metadata: Metadata = { title: "Proof of naira payment for every P2P platform · No Fake Alert" };

export default function Page() {
  return <PlatformsView />;
}
