"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

export function CopyButton({ value, label, className }: { value: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      aria-label={`Copy ${label ?? value}`}
      onClick={() => {
        navigator.clipboard.writeText(value);
        setDone(true);
        toast.success(`${label ?? "Copied"} copied`);
        setTimeout(() => setDone(false), 1500);
      }}
      className={cn("inline-flex size-8 items-center justify-center rounded-lg border border-border bg-background/60 text-muted-foreground transition-colors hover:text-foreground", className)}
    >
      {done ? <Check className="size-4 text-verified" /> : <Copy className="size-4" />}
    </button>
  );
}
