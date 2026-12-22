import { describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { tellerMessage } from "@nofakealert/sdk";
import { sharedBot } from "../src/shared-bot";

describe("shared-bot mode", () => {
  it("signs link and notify requests with the Teller key, never sending the key", async () => {
    const key = Keypair.random();
    const merchant = Keypair.random().publicKey();
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fake = (async (url: string, init: { body: string }) => {
      calls.push({ url, body: JSON.parse(init.body) });
      return new Response(JSON.stringify(url.endsWith("/link") ? { url: "https://t.me/x?start=abc" } : { delivered: 1 }), { status: 200 });
    }) as unknown as typeof fetch;
    const bot = sharedBot({ apiUrl: "https://api.example/", merchant, adId: 8, key, fetch: fake, now: () => 1_000_000_000_000 });
    expect(await bot.link()).toBe("https://t.me/x?start=abc");
    expect(await bot.notify("Alert held")).toBe(1);
    expect(calls.map((c) => c.url)).toEqual(["https://api.example/telegram/teller/link", "https://api.example/telegram/teller/notify"]);
    const n = calls[1]!.body as { ts: number; sig: string; text: string };
    expect(Keypair.fromPublicKey(key.publicKey()).verify(Buffer.from(tellerMessage("notify", merchant, 8, n.ts, n.text)), Buffer.from(n.sig, "base64"))).toBe(true);
    expect(JSON.stringify(calls)).not.toContain(key.secret());
  });
  it("surfaces the API's error message", async () => {
    const fake = (async () => new Response(JSON.stringify({ error: "that ad has no Teller key" }), { status: 400 })) as unknown as typeof fetch;
    const bot = sharedBot({ apiUrl: "https://api.example", merchant: Keypair.random().publicKey(), adId: 1, key: Keypair.random(), fetch: fake });
    await expect(bot.notify("x")).rejects.toThrow("that ad has no Teller key");
  });
});
