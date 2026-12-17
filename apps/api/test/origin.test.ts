import { describe, expect, it } from "vitest";
import { KNOWN_TEST_ADDRESSES, splitOrigin } from "../src/origin";

describe("traction split (ours vs not ours)", () => {
  it("counts anything touching one of our addresses as ours, never as outside use", () => {
    const ours = { GDESK: "desk", GPLAT: "demo platform" };
    const r = splitOrigin(
      ours,
      [{ merchant: "GDESK" }, { merchant: "GSTRANGER" }],
      [{ merchant: "GDESK", payer: "GSTRANGER", locker: "GDESK" }, { merchant: "GSTRANGER", payer: "GOTHER", locker: "GSTRANGER" }, { merchant: "GSTRANGER", payer: "GDESK", locker: "GSTRANGER" }],
      ["GPLAT", "GPLAT", "GREALPLATFORM"],
    );
    expect(r).toEqual({ ads: { ours: 1, notOurs: 1 }, deals: { ours: 2, notOurs: 1, scanned: 3 }, platformOrders: { ours: 2, notOurs: 1 } });
  });
  it("lists only public addresses (G…), each with what it is", () => {
    for (const [a, label] of Object.entries(KNOWN_TEST_ADDRESSES)) {
      expect(a).toMatch(/^G[A-Z2-7]{55}$/);
      expect(label.length).toBeGreaterThan(3);
    }
  });
});
