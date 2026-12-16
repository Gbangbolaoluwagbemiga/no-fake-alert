import { describe, expect, it } from "vitest";
import { createECDH, randomBytes } from "node:crypto";
import { generateRequestDetails } from "web-push";
import { pushService, vapidFrom } from "../src/push";
import type { IndexedEvent } from "../src/indexer";
import type { Store } from "../src/store";

function memStore(): Store {
  const kv = new Map<string, string>();
  return { getKv: async (k: string) => kv.get(k) ?? null, setKv: async (k: string, v: string) => { kv.set(k, v); } } as unknown as Store;
}
/** A subscription as a browser would make it: a real P-256 key and auth secret. */
function browserSub(endpoint: string) {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return { endpoint, keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") } };
}
const ev = (topic: string, dealId: string | null, contract = "escrow"): IndexedEvent => ({ id: topic + dealId, ledger: 1, tx: "t", contract, topic, dealId, value: {}, at: "" });

describe("Web Push for deal updates", () => {
  it("derives stable VAPID keys that web-push accepts, and encrypts a real payload", () => {
    const a = vapidFrom("secret-1");
    expect(vapidFrom("secret-1")).toEqual(a);
    expect(vapidFrom("secret-2").publicKey).not.toBe(a.publicKey);
    const req = generateRequestDetails(browserSub("https://push.example/abc"), JSON.stringify({ title: "Deal #1" }), { vapidDetails: { subject: "https://no-fake-alert.vercel.app", ...a } });
    expect(req.headers.Authorization).toMatch(/^vapid t=/);
    expect(req.headers["Content-Encoding"]).toBe("aes128gcm");
    expect((req.body as Buffer).length).toBeGreaterThan(0);
  });

  it("notifies only a deal's own subscribers, only for state changes, with no private data", async () => {
    const sent: Array<{ endpoint: string; payload: string }> = [];
    const svc = pushService(memStore(), vapidFrom("s"), undefined, async (s, payload) => { sent.push({ endpoint: s.endpoint, payload }); });
    await svc.subscribe("7", browserSub("https://push.example/a"));
    await svc.subscribe("8", browserSub("https://push.example/b"));
    const n = await svc.notify([ev("deal_released", "7"), ev("heartbeat", "7"), ev("deal_released", "9"), ev("ruled", "7", "arbitration")]);
    expect(n).toBe(1);
    expect(sent[0]!.endpoint).toBe("https://push.example/a");
    expect(JSON.parse(sent[0]!.payload)).toEqual({ title: "Deal #7", body: expect.stringContaining("Released"), url: "/deal/7", tag: "deal-7" });
  });

  it("deduplicates a browser, caps subscribers per deal, and forgets browsers that unsubscribed (410)", async () => {
    let fail = true;
    const svc = pushService(memStore(), vapidFrom("s"), undefined, async (s) => { if (fail && s.endpoint.endsWith("/0")) throw Object.assign(new Error("gone"), { statusCode: 410 }); });
    await svc.subscribe("1", browserSub("https://push.example/0"));
    expect(await svc.subscribe("1", browserSub("https://push.example/0"))).toBe(1);
    for (let i = 1; i <= 6; i++) await svc.subscribe("1", browserSub(`https://push.example/${i}`));
    expect(await svc.notify([ev("paid_claimed", "1")])).toBe(5); // capped at 5; /0 was the oldest and dropped
    fail = false;
    await svc.subscribe("2", browserSub("https://push.example/0"));
    fail = true;
    expect(await svc.notify([ev("deal_refunded", "2")])).toBe(0);
    expect(await svc.notify([ev("deal_refunded", "2")])).toBe(0);
  });
});
