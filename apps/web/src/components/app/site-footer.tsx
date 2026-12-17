import Link from "next/link";
import { LogoMark } from "@/components/logo";
import { NET, REPO_URL } from "@/lib/config";
import { contractUrl } from "@nofakealert/sdk";

export function SiteFooter() {
  const c = NET.contracts;
  return (
    <footer className="mt-24 border-t border-border/60">
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-12 sm:px-6 md:grid-cols-[1.4fr_1fr_1fr]">
        <div className="space-y-3">
          <div className="flex items-center gap-2"><LogoMark /><span className="font-display text-lg font-semibold">No Fake Alert</span></div>
          <p className="max-w-sm text-sm text-muted-foreground">
            Every naira payment, provable. Built for Stellar Hacks: Full Orbit. Testnet only: TestBank is a fictional bank and holds no real money.
          </p>
        </div>
        <div className="space-y-2 text-sm">
          <p className="font-medium">Contracts (testnet)</p>
          {(["attest", "escrow", "registry", "verifier", "arbitration"] as const).map((k) => (
            <a key={k} href={contractUrl(NET, c[k])} target="_blank" rel="noreferrer" className="flex justify-between gap-3 text-muted-foreground hover:text-foreground">
              <span className="capitalize">{k}</span><span className="font-mono text-xs">{c[k].slice(0, 6)}…{c[k].slice(-4)}</span>
            </a>
          ))}
        </div>
        <div className="space-y-2 text-sm">
          <p className="font-medium">Project</p>
          <a href={REPO_URL} target="_blank" rel="noreferrer" className="block text-muted-foreground hover:text-foreground">Source code</a>
          <Link href="/developers" className="block text-muted-foreground hover:text-foreground">SDK, Rust crate, MCP</Link>
          <Link href="/banks" className="block text-muted-foreground hover:text-foreground">Bank key registry</Link>
          <Link href="/stats" className="block text-muted-foreground hover:text-foreground">Live stats</Link>
        </div>
      </div>
    </footer>
  );
}
