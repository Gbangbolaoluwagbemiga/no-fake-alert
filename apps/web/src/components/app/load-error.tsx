import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * True once a read has failed and nothing has ever loaded. `isError` alone flickers: a polling
 * query without data goes back to "pending" on every retry.
 */
export const neverLoaded = (q: { data?: unknown; errorUpdateCount: number }) => q.data === undefined && q.errorUpdateCount > 0;

/** Shown when a read failed and there's nothing to fall back on, so an outage never looks like "nothing here". */
export function LoadError({ what, detail = "This doesn't mean there are none: Stellar testnet or your connection isn't answering.", onRetry, className }: { what: string; detail?: string; onRetry?: () => void; className?: string }) {
  return (
    <div role="alert" className={cn("flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-naira/40 bg-naira/8 p-5 text-sm", className)}>
      <p>Couldn&apos;t load {what} right now. {detail}</p>
      {onRetry && <Button variant="outline" size="sm" className="gap-2" onClick={onRetry}><RefreshCw className="size-3.5" /> Try again</Button>}
    </div>
  );
}
