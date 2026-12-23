import { describe, expect, it } from "vitest";
import { linkAccess, pathOf } from "../src/link-access";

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
