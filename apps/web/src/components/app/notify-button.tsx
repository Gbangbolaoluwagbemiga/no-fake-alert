"use client";

import { useState } from "react";
import { Bell, BellRing, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";

const flag = (dealId: string) => `nfa.push.${dealId}`;
const b64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
const supported = () => typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

/** Push notifications for one deal: released, claimed, flagged, refunded or ruled. */
export function NotifyButton({ dealId }: { dealId: string }) {
  const [on, setOn] = useState(() => typeof localStorage !== "undefined" && localStorage.getItem(flag(dealId)) === "1");
  const [busy, setBusy] = useState(false);
  if (!supported()) return null;

  const enable = async () => {
    setBusy(true);
    try {
      if ((await Notification.requestPermission()) !== "granted") throw new Error("Notifications are blocked for this site. Allow them in your browser settings.");
      const reg = (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register("/sw.js"));
      await navigator.serviceWorker.ready;
      const { publicKey } = await api.pushKey();
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(publicKey) }));
      const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
      await api.pushSubscribe(dealId, json);
      localStorage.setItem(flag(dealId), "1");
      setOn(true);
      toast.success("You'll get a notification when this deal changes.");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button variant="outline" size="sm" className="gap-2" disabled={busy || on} onClick={enable} aria-pressed={on}>
      {busy ? <Loader2 className="animate-spin" /> : on ? <BellRing /> : <Bell />} {on ? "Notifications on" : "Notify me"}
    </Button>
  );
}
