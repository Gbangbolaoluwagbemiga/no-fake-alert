import { describe, expect, it } from "vitest";
import { latestUsd, startRate, type CbnRow } from "../src/rate";

const row = (currency: string, ratedate: string, centralrate: string): CbnRow => ({ currency, ratedate, centralrate, buyingrate: "0", sellingrate: "0" });

describe("indicative rate (CBN)", () => {
  it("takes the newest US dollar row as kobo per dollar", () => {
    const rows = [row("US DOLLAR", "2026-12-15", "1398.1756"), row("POUNDS STERLING", "2026-12-16", "1870.1"), row("US DOLLAR", "2026-12-16", "1398.8812"), row("US DOLLAR", "2026-12-14", "1397.0317")];
    expect(latestUsd(rows)).toEqual({ date: "2026-12-16", centralKobo: 139_888 });
  });

  it("rejects junk rather than showing a wrong number", () => {
    expect(latestUsd([])).toBeNull();
    expect(latestUsd([row("US DOLLAR", "2026-12-16", "abc")])).toBeNull();
    expect(latestUsd([row("US DOLLAR", "2026-12-16", "-5")])).toBeNull();
    expect(latestUsd([row("US DOLLAR", "16/12/2026", "1398")])).toBeNull();
  });

  it("stays empty (no unofficial fallback) when the CBN feed fails", async () => {
    const svc = startRate(() => undefined, (async () => new Response("down", { status: 503 })) as typeof fetch);
    await svc.refresh();
    expect(svc.get()).toBeNull();
  });
});
