import { createECDH, createHmac } from "node:crypto";
import { sendNotification, type PushSubscription } from "web-push";
import type { IndexedEvent } from "./indexer";
import type { Store } from "./store";

/**
 * Web Push for deal updates (CLAUDE.md 4.10 #7). A browser subscribes for one deal. When the
 * indexer sees that deal's next on-chain event, the subscriber gets a notification that
 * opens the deal page. Payloads carry only the deal number and a state; no names, amounts
 * or addresses.
 */
export const DEAL_MESSAGES: Record<string, string> = {
  paid_claimed: "Payment claimed with a debit proof. The default timer is running.",
  dispute_opened: "Flagged “not received”. Open the deal to respond.",
  deal_released: "Released: the bank alert was proven on Stellar.",
  deal_refunded: "Refunded: the deal expired unpaid.",
  deal_resolved: "The arbiter has ruled.",
};

const MAX_PER_DEAL = 5;
const key = (dealId: string) => `push.deal.${dealId}`;

/**
 * VAPID keys derived from a server secret: stable across restarts and deploys, with no new
 * secret to manage. The private scalar is HMAC output; for P-256 the chance it's out of range
 * is about 2^-32, and that case falls through to a second label.
 */
export function vapidFrom(secret: string): { publicKey: string; privateKey: string } {
  for (const label of ["nfa-vapid", "nfa-vapid-2"]) {
    const priv = createHmac("sha256", secret).update(label).digest();
    try {
      const ecdh = createECDH("prime256v1");
      ecdh.setPrivateKey(priv);
      return { publicKey: ecdh.getPublicKey().toString("base64url"), privateKey: priv.toString("base64url") };
    } catch { /* out of range: try the next label */ }
  }
  throw new Error("could not derive a VAPID key");
}

type Send = (sub: PushSubscription, payload: string) => Promise<unknown>;

export function pushService(store: Store, vapid: { publicKey: string; privateKey: string }, subject = "https://no-fake-alert.vercel.app", send?: Send) {
  const deliver: Send = send ?? ((sub, payload) => sendNotification(sub, payload, { vapidDetails: { subject, ...vapid }, TTL: 3600 }));
  const load = async (dealId: string): Promise<PushSubscription[]> => JSON.parse((await store.getKv(key(dealId))) ?? "[]") as PushSubscription[];

  return {
    publicKey: vapid.publicKey,

    /** Adds a browser to a deal's subscribers (deduplicated by endpoint, at most 5 per deal). */
    async subscribe(dealId: string, sub: PushSubscription) {
      const subs = (await load(dealId)).filter((s) => s.endpoint !== sub.endpoint);
      subs.push({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } });
      await store.setKv(key(dealId), JSON.stringify(subs.slice(-MAX_PER_DEAL)));
      return subs.length;
    },

    /** Called with each batch of indexed events; notifies the subscribers of each affected deal. */
    async notify(events: IndexedEvent[]) {
      let sent = 0;
      for (const e of events) {
        const text = e.contract === "escrow" && e.dealId ? DEAL_MESSAGES[e.topic] : undefined;
        if (!text || !e.dealId) continue;
        const subs = await load(e.dealId);
        if (subs.length === 0) continue;
        const payload = JSON.stringify({ title: `Deal #${e.dealId}`, body: text, url: `/deal/${e.dealId}`, tag: `deal-${e.dealId}` });
        const gone = new Set<string>();
        for (const s of subs) {
          try { await deliver(s, payload); sent++; }
          catch (err) {
            const code = (err as { statusCode?: number }).statusCode;
            if (code === 404 || code === 410) gone.add(s.endpoint); // the browser unsubscribed
          }
        }
        if (gone.size) await store.setKv(key(e.dealId), JSON.stringify(subs.filter((s) => !gone.has(s.endpoint))));
      }
      return sent;
    },
  };
}

export type PushService = ReturnType<typeof pushService>;
