import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { decodeRaw, gmailQuery, watchGmail } from "../src/gmail";
import { TESTBANK_CREDIT } from "@nofakealert/bank-templates";
import { checkDkim } from "../src/dkim-check";

const pem = readFileSync(join(import.meta.dirname, "../../../fixtures/testbank/keys/nfa2026.public.pem"), "utf8");

const eml = readFileSync(join(import.meta.dirname, "../../../fixtures/testbank/credit-50013.eml"), "latin1");
const b64url = (s: string) => Buffer.from(s, "latin1").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

describe("Gmail API source", () => {
  it("only ever asks Gmail for the bank's recent alerts", () => {
    expect(gmailQuery(["alerts@testbank.nfa"])).toBe('from:("alerts@testbank.nfa") newer_than:2d');
    expect(gmailQuery(["a@x.ng", "bank.ng"], 1)).toBe('from:("a@x.ng" OR "bank.ng") newer_than:1d');
    // Anything that could widen the query is dropped, and an empty sender list is refused.
    expect(gmailQuery(["alerts@testbank.nfa", ") OR in:anywhere ("])).toBe('from:("alerts@testbank.nfa") newer_than:2d');
    expect(() => gmailQuery([") OR (x"])).toThrow(/GMAIL_FROM is required/);
  });

  it("returns the exact signed bytes, so DKIM still verifies", () => {
    expect(decodeRaw(b64url(eml))).toBe(eml);
    expect(checkDkim(decodeRaw(b64url(eml)), TESTBANK_CREDIT, pem).ok).toBe(true);
    expect(checkDkim(decodeRaw(b64url(eml.replace("50,013.00", "50,018.00"))), TESTBANK_CREDIT, pem).ok).toBe(false);
  });

  it("refreshes the token once, fetches each new alert once, and submits it raw", async () => {
    const calls: string[] = [];
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      calls.push(url.split("?")[0]!);
      if (url.startsWith("https://oauth2.googleapis.com/token")) {
        expect(String(init?.body)).toContain("grant_type=refresh_token");
        return Response.json({ access_token: "at", expires_in: 3600 });
      }
      expect((init?.headers as Record<string, string>).authorization).toBe("Bearer at");
      if (url.includes("/messages?")) {
        expect(decodeURIComponent(url)).toContain('from:("alerts@testbank.nfa")');
        return Response.json({ messages: [{ id: "m1" }] });
      }
      return Response.json({ id: "m1", raw: b64url(eml) });
    }) as unknown as typeof fetch;
    const got: Array<[string, string]> = [];
    const w = watchGmail({ clientId: "c", clientSecret: "s", refreshToken: "r", from: ["alerts@testbank.nfa"], pollSecs: 3600 }, (e, id) => got.push([id, e]), () => {}, fetchImpl);
    await new Promise((r) => setTimeout(r, 30));
    expect(await w.check()).toBe(0); // already seen
    w.close();
    expect(got).toEqual([["gmail:m1", eml]]);
    expect(calls.filter((c) => c.includes("oauth2")).length).toBe(1);
  });

  it("reads every page, oldest first, and one unreadable message doesn't hide the rest", async () => {
    const all = Array.from({ length: 230 }, (_, i) => `m${i}`); // m0 is the newest
    let broken = true;
    const fetchImpl = (async (url: string) => {
      if (url.startsWith("https://oauth2.googleapis.com/token")) return Response.json({ access_token: "at", expires_in: 3600 });
      const u = new URL(url);
      if (u.pathname.endsWith("/messages")) {
        const from = Number(u.searchParams.get("pageToken") ?? 0);
        const to = from + Number(u.searchParams.get("maxResults"));
        return Response.json({ messages: all.slice(from, to).map((id) => ({ id })), ...(to < all.length ? { nextPageToken: String(to) } : {}) });
      }
      const id = u.pathname.split("/").at(-1)!;
      if (id === "m200" && broken) return new Response("", { status: 500 });
      return Response.json({ id, raw: b64url(eml) });
    }) as unknown as typeof fetch;
    const got: string[] = [];
    const w = watchGmail({ clientId: "c", clientSecret: "s", refreshToken: "r", from: ["alerts@testbank.nfa"], pollSecs: 3600 }, (_e, id) => got.push(id), () => {}, fetchImpl);
    await w.check();
    expect(got).toHaveLength(229);
    expect(got[0]).toBe("gmail:m229");
    expect(got.at(-1)).toBe("gmail:m0");
    broken = false;
    expect(await w.check()).toBe(1);
    expect(got.at(-1)).toBe("gmail:m200");
    w.close();
  });
});
