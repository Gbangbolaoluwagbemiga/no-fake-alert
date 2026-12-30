import { describe, expect, it } from "vitest";
import { openStore } from "../src/store";
import { kycService } from "../src/kyc";

describe("mock KYC (T19 support, MOCK: test only)", () => {
  it("stores a normalised name once per address and never overwrites it", async () => {
    const k = kycService(await openStore(), "mock");
    const r = await k.mockVerify("CBUYER", "  tunde  Adébayo ");
    expect(r).toMatchObject({ ok: true, record: { name: "ADEBAYO TUNDE", provider: "mock" } });
    expect(await k.mockVerify("CBUYER", "Chioma Okafor")).toMatchObject({ ok: false, error: expect.stringMatching(/already/) });
    expect((await k.get("CBUYER"))?.name).toBe("ADEBAYO TUNDE");
  });
  it("needs a first and last name, and is refused when the server uses the real provider", async () => {
    expect(await kycService(await openStore(), "mock").mockVerify("C1", "Tunde")).toMatchObject({ ok: false });
    expect(await kycService(await openStore(), "didit").mockVerify("C1", "Tunde Adebayo")).toMatchObject({ ok: false, error: expect.stringMatching(/disabled/) });
  });
  it("a server using Didit doesn't count names typed under the mock", async () => {
    const store = await openStore();
    await kycService(store, "mock").mockVerify("CBUYER", "Tunde Adebayo");
    expect(await kycService(store, "didit").get("CBUYER")).toBeNull();
    expect((await kycService(store, "mock").get("CBUYER"))?.name).toBe("ADEBAYO TUNDE");
  });
});
