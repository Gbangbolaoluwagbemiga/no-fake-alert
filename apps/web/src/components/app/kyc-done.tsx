"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { BadgeCheck, Clock, Loader2, ShieldX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";

/**
 * Didit sends the person back here with `verificationSessionId`. The status in the URL is ignored:
 * the API re-reads the decision from Didit with its own key, so a hand-edited link verifies nothing.
 */
export function KycDone() {
  const params = useSearchParams();
  const sessionId = params.get("verificationSessionId") ?? params.get("session_id") ?? "";
  const [state, setState] = useState<{ kind: "loading" | "approved" | "pending" | "failed"; text?: string }>(
    sessionId ? { kind: "loading" } : { kind: "failed", text: "This link has no verification session." },
  );
  // The button only renders after the result arrives (client-side), so reading storage here is safe.
  const [back] = useState(() => (typeof window === "undefined" ? "/market" : sessionStorage.getItem("nfa-kyc-return") ?? "/market"));
  useEffect(() => {
    if (!sessionId) return;
    let stop = false;
    const check = async (tries: number) => {
      try {
        const r = await api.kycDiditComplete(sessionId);
        if (stop) return;
        if (r.verified) setState({ kind: "approved" });
        else if (r.status === "Declined" || r.status === "Abandoned") setState({ kind: "failed", text: `Didit's result: ${r.status}. You can try again from the deal page.` });
        else if (tries > 0) setTimeout(() => void check(tries - 1), 4000);
        else setState({ kind: "pending", text: `Didit's result: ${r.status}. A reviewer may still be looking; your deal page updates once it's approved.` });
      } catch (e) {
        if (!stop) setState({ kind: "failed", text: (e as Error).message });
      }
    };
    void check(10);
    return () => { stop = true; };
  }, [sessionId]);
  return (
    <div className="mx-auto max-w-xl px-4 py-16 text-center">
      {state.kind === "loading" && <><Loader2 className="mx-auto size-10 animate-spin text-muted-foreground" /><p className="mt-4">Reading the result from Didit…</p></>}
      {state.kind === "approved" && <><BadgeCheck className="mx-auto size-12 text-verified" /><h1 className="mt-4 font-display text-3xl font-semibold">ID verified</h1><p className="mt-2 text-muted-foreground">This is a one-time check: it covers every deal you make with this wallet. Teller will now check that the naira comes from an account in your name. A payment from someone else&apos;s account is held for the merchant to review.</p></>}
      {state.kind === "pending" && <><Clock className="mx-auto size-12 text-naira" /><h1 className="mt-4 font-display text-3xl font-semibold">Not decided yet</h1><p className="mt-2 text-muted-foreground">{state.text}</p></>}
      {state.kind === "failed" && <><ShieldX className="mx-auto size-12 text-forged" /><h1 className="mt-4 font-display text-3xl font-semibold">Not verified</h1><p className="mt-2 text-muted-foreground">{state.text}</p></>}
      {state.kind !== "loading" && <Button asChild className="mt-8"><Link href={back}>{back.startsWith("/deal/") ? "Back to your deal" : "Continue"}</Link></Button>}
    </div>
  );
}
