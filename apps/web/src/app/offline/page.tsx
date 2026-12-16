import Link from "next/link";
import { WifiOff } from "lucide-react";

export const metadata = { title: "Offline" };

/** Served by the service worker when a page can't load. Deals are safe on-chain while you're offline. */
export default function Offline() {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center px-6 py-24 text-center">
      <WifiOff className="size-10 text-muted-foreground" />
      <h1 className="mt-4 font-display text-3xl font-semibold">You&apos;re offline</h1>
      <p className="mt-3 text-muted-foreground">
        Your deals are safe: the USDC is locked in the escrow on Stellar, and every timer is on-chain. Nothing is lost while
        you reconnect.
      </p>
      <Link href="/market" className="mt-6 rounded-full bg-verified px-5 py-2 text-sm font-medium text-primary-foreground">Try again</Link>
    </div>
  );
}
