"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BadgeCheck, Fingerprint, Loader2, LogOut, Copy, ExternalLink, Send, UserCheck, Wallet } from "lucide-react";
import { toast } from "sonner";
import { accountUrl, shortAddress } from "@nofakealert/sdk";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useWallet } from "@/lib/wallet";
import { NET } from "@/lib/config";
import { api } from "@/lib/api";
import { startIdCheck } from "@/lib/id-check";
import { TelegramDialog } from "./telegram-connect";

/** One ID check per wallet: the result is stored against the address and covers every later deal. */
function IdCheckItem({ address }: { address: string }) {
  const kyc = useQuery({ queryKey: ["kyc", address], queryFn: () => api.kyc(address), retry: 1 });
  if (!kyc.data?.offers?.didit) return null;
  if (kyc.data.verified && kyc.data.provider === "didit") {
    return (
      <DropdownMenuItem disabled data-testid="id-check" className="data-[disabled]:opacity-100">
        <BadgeCheck className="text-verified" /> {kyc.data.sandbox ? "ID check done (sandbox: test data)" : "ID verified for this wallet"}
      </DropdownMenuItem>
    );
  }
  return (
    <DropdownMenuItem data-testid="id-check" onClick={() => void startIdCheck(address).catch((e: Error) => toast.error(e.message))}>
      <UserCheck /> Verify your ID (one time)
    </DropdownMenuItem>
  );
}

export function ConnectButton({ size = "sm" }: { size?: "sm" | "default" | "lg" }) {
  const w = useWallet();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [telegram, setTelegram] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  if (w.status === "connected" && w.address) {
    return (
      <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size={size} className="gap-2 font-mono text-xs" data-testid="wallet-button">
            <span className="relative flex size-2">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-verified opacity-60" />
              <span className="relative inline-flex size-2 rounded-full bg-verified" />
            </span>
            {shortAddress(w.address)}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Passkey smart account · testnet</DropdownMenuLabel>
          <DropdownMenuItem onClick={() => { navigator.clipboard.writeText(w.address!); toast.success("Address copied"); }}>
            <Copy /> Copy address
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <a href={accountUrl(NET, w.address)} target="_blank" rel="noreferrer"><ExternalLink /> View on stellar.expert</a>
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setTelegram(true)} data-testid="telegram-link">
            <Send /> Get Telegram updates
          </DropdownMenuItem>
          <IdCheckItem address={w.address} />
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={() => w.disconnect()}>
            <LogOut /> Disconnect
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <TelegramDialog address={w.address} open={telegram} onOpenChange={setTelegram} />
      </>
    );
  }

  const busy = w.status === "connecting" || w.status === "loading";
  // Shown in the dialog, not as a toast: a toast is gone in 4 seconds, and a refusal such as
  // "Sponsorship limit reached. Try again in 1500s." then looks like a sign-in that hangs.
  const run = async (fn: () => Promise<void>, ok: string) => {
    setProblem(null);
    try { await fn(); toast.success(ok); setOpen(false); } catch (e) { setProblem((e as Error).message); }
  };

  return (
    <>
      <Button size={size} onClick={() => setOpen(true)} disabled={w.status === "loading"} className="gap-2">
        {busy ? <Loader2 className="animate-spin" /> : <Fingerprint />} Sign in
      </Button>
      <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) setProblem(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <div className="mb-2 flex size-12 items-center justify-center rounded-2xl bg-verified/12 text-verified ring-1 ring-verified/30">
              <Fingerprint className="size-6" />
            </div>
            <DialogTitle className="font-display text-2xl">Your face or fingerprint is your wallet</DialogTitle>
            <DialogDescription>
              A passkey smart account on Stellar testnet. No seed phrase, no XLM: fees are sponsored. Your passkey never leaves this device.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Label htmlFor="nm" className="text-xs text-muted-foreground">Name for this passkey (shown only on your device)</Label>
            <Input id="nm" placeholder="e.g. Ada's phone" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
            <Button className="w-full gap-2" size="lg" disabled={busy} onClick={() => run(() => w.create(name), "Wallet created")}>
              {busy ? <Loader2 className="animate-spin" /> : <Wallet />} Create a new wallet
            </Button>
            <Button variant="outline" className="w-full gap-2" size="lg" disabled={busy} onClick={() => run(w.connect, "Signed in")}>
              <Fingerprint /> I already have one
            </Button>
            {problem && <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">{problem}</p>}
          </div>
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            Uses Stellar&apos;s Smart Account Kit with OpenZeppelin smart accounts. Testnet only. No real money.
          </p>
        </DialogContent>
      </Dialog>
    </>
  );
}
