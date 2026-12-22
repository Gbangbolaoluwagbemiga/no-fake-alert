import type { Keypair } from "@stellar/stellar-sdk";
import { tellerMessage } from "@nofakealert/sdk";

/**
 * Shared-bot mode: instead of running its own Telegram bot, Teller sends its alerts through
 * NFA's shared bot (the API). Each request is signed with Teller's scoped `teller_signer` key,
 * which the API checks against the ad on-chain, so only this merchant's own Teller can reach
 * the merchant's private chat. The key is never sent; only signatures are.
 */
export function sharedBot(o: { apiUrl: string; merchant: string; adId: number; key: Keypair; fetch?: typeof fetch; now?: () => number }) {
  const f = o.fetch ?? fetch;
  const ts = () => Math.floor((o.now ?? Date.now)() / 1000);
  const body = (purpose: "link" | "notify", text = "") => {
    const t = ts();
    const sig = Buffer.from(o.key.sign(Buffer.from(tellerMessage(purpose, o.merchant, o.adId, t, text)))).toString("base64");
    return JSON.stringify({ merchant: o.merchant, adId: o.adId, ts: t, sig, ...(purpose === "notify" ? { text } : {}) });
  };
  const post = async (path: string, b: string) => {
    const r = await f(`${o.apiUrl.replace(/\/$/, "")}/telegram/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: b });
    const j = (await r.json().catch(() => ({}))) as { url?: string; delivered?: number; error?: string };
    if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
    return j;
  };
  return {
    /** A one-time t.me link that makes the chat that opens it this merchant's private chat. */
    async link(): Promise<string> { return (await post("teller/link", body("link"))).url!; },
    async notify(text: string): Promise<number> { return (await post("teller/notify", body("notify", text.slice(0, 1500)))).delivered ?? 0; },
  };
}
