import { rosette } from "@/lib/seal";
import { cn } from "@/lib/utils";

const PETALS = rosette(6, 4, 0.22, 0.94);

/** The proof seal from the home page, cut down to the few lines that stay sharp at 28 pixels. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" fill="none" aria-hidden className={cn("size-7", className)}>
      <path d={PETALS} className="stroke-verified" strokeWidth="1.05" strokeLinejoin="round" />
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
