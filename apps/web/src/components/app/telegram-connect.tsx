"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, Check, Copy, Loader2, RefreshCw, Send, Unplug } from "lucide-react";
import { toast } from "sonner";
import { renderSVG } from "uqr";
import { shortAddress } from "@nofakealert/sdk";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api, type TelegramLink } from "@/lib/api";

const key = (address: string) => `nfa.telegram.${address}`;
const read = (address: string) => { try { return localStorage.getItem(key(address)); } catch { return null; } };
const write = (address: string, code: string | null) => {
  try { if (code) localStorage.setItem(key(address), code); else localStorage.removeItem(key(address)); } catch { /* private window: the link lasts until the tab closes */ }
};

/**
 * Whether this browser's wallet is linked to a Telegram chat. The one-time code made here is the
 * only handle: the server answers for that code alone, so nobody can look up who uses Telegram.
 */
export function useTelegram(address: string) {
  const qc = useQueryClient();
  const code = useQuery({ queryKey: ["telegram-code", address], queryFn: () => read(address), staleTime: Infinity }).data ?? null;
  const state = useQuery({
    queryKey: ["telegram-state", code],
    queryFn: () => api.telegramState(code!),
    enabled: !!code,
    // Waiting for a tap on Start: ask often. Once linked, a rare check notices an /unlink in the chat.
    refetchInterval: (q) => (q.state.data?.state === "linked" ? 60_000 : q.state.data?.state === "expired" ? false : 2_000),
    refetchIntervalInBackground: true,
  }).data?.state;
  const setCode = (c: string | null) => { write(address, c); qc.setQueryData(["telegram-code", address], c); };
  return { code, state: code ? state : undefined, linked: !!code && state === "linked", setCode };
}

/**
 * Links a Telegram chat to the connected wallet. It opens the Telegram app itself (tg://), because
 * some networks block the t.me website, and offers a QR code and a message to paste as other ways in.
 */
export function TelegramDialog({ address, open, onOpenChange }: { address: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" data-testid="telegram-dialog">{open && <Body address={address} />}</DialogContent>
    </Dialog>
  );
}

function Body({ address }: { address: string }) {
  const tg = useTelegram(address);
  const [link, setLink] = useState<TelegramLink | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const connect = async () => {
    setBusy(true);
    try {
      const l = await api.telegramLink(address);
      setLink(l);
      tg.setCode(l.code);
      window.location.assign(l.appUrl); // hands over to the app; this page stays where it is
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const disconnect = async () => {
    setBusy(true);
    try { await api.telegramUnlink(tg.code!); tg.setCode(null); setLink(null); toast.success("Telegram disconnected from this wallet."); }
    catch (e) { toast.error((e as Error).message); }
    finally { setBusy(false); }
  };

  if (tg.linked) {
    return (
      <>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-verified"><BadgeCheck className="size-5" /> Telegram connected</DialogTitle>
          <DialogDescription>{shortAddress(address)} now messages your Telegram when a deal opens, is paid, is released or needs you.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-2" data-testid="telegram-linked">
          <Button asChild className="gap-2"><a href="tg://resolve?domain=noFakeAlertBot"><Send /> Open the chat</a></Button>
          <Button variant="outline" className="gap-2" disabled={busy} onClick={() => void disconnect()}><Unplug /> Disconnect</Button>
        </div>
      </>
    );
  }

  const waiting = link && tg.state !== "expired";
  return (
    <>
      <DialogHeader>
        <DialogTitle>Get deal updates on Telegram</DialogTitle>
        <DialogDescription>
          Links your Telegram to {shortAddress(address)}. The bot only sends facts already public on Stellar, never bank details, and it can&apos;t move money.
        </DialogDescription>
      </DialogHeader>
      {!waiting ? (
        <Button size="lg" className="gap-2" disabled={busy} onClick={() => void connect()}>
          {busy ? <Loader2 className="animate-spin" /> : link ? <RefreshCw /> : <Send />} {link ? "That link expired. Make a new one" : "Connect Telegram"}
        </Button>
      ) : (
        <div className="min-w-0 space-y-4">
          <div className="flex items-center gap-3 rounded-xl border border-verified/30 bg-verified/8 p-3" role="status">
            <Loader2 className="size-5 shrink-0 animate-spin text-verified" />
            <p>Telegram is opening. Tap <b>Start</b> there, and this window will show you&apos;re connected.</p>
          </div>
          <Button asChild size="lg" className="w-full gap-2"><a href={link.appUrl} data-testid="telegram-app"><Send /> Open Telegram</a></Button>
          <div className="flex items-center gap-4 rounded-xl border p-3">
            <div className="size-28 shrink-0 rounded-lg bg-white p-1.5 [&>svg]:size-full" role="img" aria-label="QR code that opens the bot in Telegram" dangerouslySetInnerHTML={{ __html: renderSVG(link.url, { border: 0 }) }} />
            <div className="min-w-0 flex-1 space-y-2 text-xs text-muted-foreground">
              <p><b className="text-foreground">On your phone?</b> Scan this with its camera.</p>
              <p><b className="text-foreground">Nothing opened?</b> Send this message to <b>@{link.bot}</b> in Telegram:</p>
              <Button variant="outline" size="sm" className="w-full min-w-0 justify-between gap-2 font-mono text-[11px]" data-testid="telegram-copy"
                onClick={() => { void navigator.clipboard.writeText(`/start ${link.code}`); setCopied(true); }}>
                <span className="min-w-0 truncate">/start {link.code}</span>{copied ? <Check /> : <Copy />}
              </Button>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">The link works once and expires in {Math.round(link.expiresInSecs / 60)} minutes. Don&apos;t share it.</p>
        </div>
      )}
    </>
  );
}

/** A visible way in, for pages where someone is waiting on a deal. */
export function TelegramButton({ address }: { address: string }) {
  const [open, setOpen] = useState(false);
  const { linked } = useTelegram(address);
  return (
    <>
      <Button variant="outline" size="sm" className="gap-2" onClick={() => setOpen(true)} data-testid="telegram-button">
        {linked ? <BadgeCheck className="text-verified" /> : <Send />} {linked ? "Telegram connected" : "Get Telegram updates"}
      </Button>
      <TelegramDialog address={address} open={open} onOpenChange={setOpen} />
    </>
  );
}
