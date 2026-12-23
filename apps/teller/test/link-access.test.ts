import { describe, expect, it } from "vitest";
import { bearerOf, jobTag, linkAccess, pathOf, readBody, tokenMatches } from "../src/link-access";

const TOKEN = "k3J9-random-link-token-0123456789";

describe("GET /telegram-link access (cloud Teller)", () => {
  it("lets the merchant's own machine in without a token", () => {
    expect(linkAccess({ url: "/telegram-link", remoteAddress: "127.0.0.1" })).toBe("local");
    expect(linkAccess({ url: "/telegram-link", remoteAddress: "::ffff:127.0.0.1" })).toBe("local");
  });
  it("refuses remote callers when no TELLER_LINK_TOKEN is set", () => {
    expect(linkAccess({ url: `/telegram-link?token=${TOKEN}`, remoteAddress: "203.0.113.9" })).toBeNull();
  });
  it("accepts a remote caller only with the exact token", () => {
    expect(linkAccess({ url: `/telegram-link?token=${TOKEN}`, remoteAddress: "203.0.113.9" }, TOKEN)).toBe("token");
    expect(linkAccess({ url: `/telegram-link?token=${TOKEN}x`, remoteAddress: "203.0.113.9" }, TOKEN)).toBeNull();
    expect(linkAccess({ url: "/telegram-link?token=", remoteAddress: "203.0.113.9" }, TOKEN)).toBeNull();
    expect(linkAccess({ url: "/telegram-link", remoteAddress: "203.0.113.9" }, TOKEN)).toBeNull();
  });
  it("routes on the path, ignoring the query", () => {
    expect(pathOf(`/telegram-link?token=${TOKEN}`)).toBe("/telegram-link");
    expect(pathOf("/healthz")).toBe("/healthz");
  });
});

describe("HTTP inbox helpers", () => {
  it("matches a token only when it's exactly right", () => {
    const t = "a".repeat(32);
    expect(tokenMatches(t, t)).toBe(true);
    expect(tokenMatches(t + "b", t)).toBe(false);
    expect(tokenMatches(null, t)).toBe(false);
    expect(tokenMatches(t, undefined)).toBe(false); // no token configured: the inbox stays closed
  });
  it("reads a bearer token", () => {
    expect(bearerOf("Bearer abc123")).toBe("abc123");
    expect(bearerOf("bearer abc123")).toBe("abc123");
    expect(bearerOf("Basic abc123")).toBeNull();
    expect(bearerOf(undefined)).toBeNull();
  });
  it("refuses a body over the limit without buffering it", async () => {
    async function* chunks(n: number) { for (let i = 0; i < n; i++) yield Buffer.alloc(1024, 65); }
    expect(await readBody(chunks(4), 8 * 1024)).toHaveLength(4096);
    expect(await readBody(chunks(9), 8 * 1024)).toBeNull();
  });
});

describe("HTTP inbox job tags", () => {
  it("accepts a deal id or a platform order tag", () => {
    expect(jobTag("37")).toBe("37");
    expect(jobTag(`order-${"ab".repeat(32)}`)).toBe(`order-${"ab".repeat(32)}`);
  });
  it("ignores anything else", () => {
    for (const v of [null, undefined, "", "-1", "1".repeat(20), "order-xyz", `order-${"AB".repeat(32)}`, `order-${"ab".repeat(31)}`, "37\nx"]) expect(jobTag(v)).toBeUndefined();
  });
});
