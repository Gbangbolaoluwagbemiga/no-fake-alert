import { cn } from "@/lib/utils";

/** A sealed envelope whose flap is a check mark: the alert, proven. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" fill="none" aria-hidden className={cn("size-7", className)}>
      <rect x="1.5" y="1.5" width="29" height="29" rx="9" className="fill-verified/12 stroke-verified/50" strokeWidth="1" />
      <path d="M7.5 11.5h17v10a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-10Z" className="stroke-verified" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="m11 15.2 3.6 3.3 6.6-6.9" className="stroke-verified" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("flex items-center gap-2", className)}>
      <LogoMark className="shrink-0" />
      <span className="whitespace-nowrap font-display text-[1.05rem] font-semibold tracking-tight max-[359px]:text-[0.95rem]">
        No Fake <span className="text-verified">Alert</span>
      </span>
    </span>
  );
}
