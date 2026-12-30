"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown, Menu, Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { motion } from "motion/react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Logo } from "@/components/logo";
import { ConnectButton } from "./connect-button";
import { cn } from "@/lib/utils";

export const NAV: Array<{ href: string; label: string }> = [
  { href: "/platforms", label: "For platforms" },
  { href: "/verify", label: "Verify an alert" },
  { href: "/developers", label: "Developers" },
  { href: "/stats", label: "Stats" },
];

/**
 * NFA's own USDC marketplace: the reference app that runs the full design (escrow, both proofs,
 * bonded disputes). Kept and tested, but out of the main navigation (D-032).
 */
export const REFERENCE_NAV: Array<{ href: string; label: string }> = [
  { href: "/market", label: "Market" },
  { href: "/merchant", label: "Merchant" },
  { href: "/proofs", label: "Proofs" },
  { href: "/disputes", label: "Disputes" },
  { href: "/arbiter", label: "Arbiter" },
  { href: "/fund", label: "Fund" },
  { href: "/testbank", label: "TestBank" },
];
const REFERENCE_PATHS = [...REFERENCE_NAV.map((n) => n.href), "/deal", "/proof/"];

/** Desktop entry to the reference app (Market, Merchant, …), which is off the main nav (D-032). */
function ReferenceMenu({ active }: { active: boolean }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className={cn("flex items-center gap-1 rounded-full px-3 py-1.5 text-sm transition-colors", active ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground")}>
          Reference app <ChevronDown className="size-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-52">
        <DropdownMenuLabel className="text-xs text-muted-foreground">USDC marketplace on NFA proofs</DropdownMenuLabel>
        {REFERENCE_NAV.map((n) => (
          <DropdownMenuItem key={n.href} asChild><Link href={n.href}>{n.label}</Link></DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function SiteHeader() {
  const path = usePathname();
  const { resolvedTheme, setTheme } = useTheme();
  const inReference = REFERENCE_PATHS.some((p) => path.startsWith(p));
  return (
    <header className="glass sticky top-0 z-50 border-b border-border/60">
      <div className="mx-auto flex h-16 max-w-7xl items-center gap-2 px-4 sm:gap-6 sm:px-6">
        <Link href="/" aria-label="No Fake Alert home"><Logo /></Link>
        <nav className="hidden items-center gap-1 whitespace-nowrap lg:flex" aria-label="Main">
          {NAV.map((n) => {
            const active = path.startsWith(n.href);
            return (
              <Link key={n.href} href={n.href} className={cn("relative rounded-full px-3 py-1.5 text-sm transition-colors", active ? "text-foreground" : "text-muted-foreground hover:text-foreground")}>
                {active && <motion.span layoutId="nav-pill" className="absolute inset-0 -z-10 rounded-full bg-secondary" transition={{ type: "spring", bounce: 0.2, duration: 0.5 }} />}
                {n.label}
              </Link>
            );
          })}
          <ReferenceMenu active={inReference} />
        </nav>
        <div className="ml-auto flex items-center gap-0.5 sm:gap-2">
          <span className="hidden items-center gap-1.5 rounded-full border border-naira/30 bg-naira/10 px-2.5 py-1 text-[11px] font-medium text-naira sm:flex">
            <span className="size-1.5 rounded-full bg-naira" /> Testnet
          </span>
          <Button variant="ghost" size="icon" aria-label="Toggle theme" onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}>
            <Sun className="hidden dark:block" /><Moon className="dark:hidden" />
          </Button>
          {inReference && <span className="max-[359px]:[&_button_svg]:hidden"><ConnectButton /></span>}
          <Sheet>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Menu"><Menu /></Button>
            </SheetTrigger>
            <SheetContent side="right" className="w-72">
              <SheetHeader><SheetTitle><Logo /></SheetTitle></SheetHeader>
              <nav className="mt-2 flex flex-col px-2">
                {NAV.map((n) => (
                  <Link key={n.href} href={n.href} className={cn("rounded-lg px-3 py-3 text-base", path.startsWith(n.href) ? "bg-secondary" : "text-muted-foreground")}>{n.label}</Link>
                ))}
                <p className="mt-4 px-3 pb-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">Reference app</p>
                {REFERENCE_NAV.map((n) => (
                  <Link key={n.href} href={n.href} className={cn("rounded-lg px-3 py-2 text-sm", path.startsWith(n.href) ? "bg-secondary" : "text-muted-foreground")}>{n.label}</Link>
                ))}
              </nav>
            </SheetContent>
          </Sheet>
        </div>
      </div>
      {inReference && (
        <div className="border-t border-border/40">
          <nav className="mx-auto flex h-10 max-w-7xl items-center gap-1 overflow-x-auto px-4 text-xs sm:px-6" aria-label="Reference app">
            <span className="mr-2 shrink-0 font-semibold uppercase tracking-[0.18em] text-muted-foreground">Reference app</span>
            {REFERENCE_NAV.map((n) => (
              <Link key={n.href} href={n.href} className={cn("shrink-0 rounded-full px-2.5 py-1", path.startsWith(n.href) ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground")}>{n.label}</Link>
            ))}
          </nav>
        </div>
      )}
    </header>
  );
}
