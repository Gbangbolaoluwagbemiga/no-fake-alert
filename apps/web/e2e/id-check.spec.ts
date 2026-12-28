import { expect, test } from "@playwright/test";

/** Didit's side is stubbed: a real check needs a person's ID. The API's own tests cover the decision. */
test("one ID check per wallet: offered in the wallet menu, then shown as done", async ({ page, context }) => {
  let verified = false, asked = "";
  await page.route(/\/kyc\/[GC][A-Z2-7]{55}$/, (r) => r.fulfill({ json: { verified, provider: verified ? "didit" : "mock", mock: !verified, sandbox: false, offers: { mock: true, didit: true, diditSandbox: false } } }));
  await page.route(/\/kyc\/didit\/session$/, (r) => {
    asked = (r.request().postDataJSON() as { address: string }).address;
    return r.fulfill({ json: { url: new URL("/kyc/done?verificationSessionId=stub-session-1", page.url()).href, sessionId: "stub-session-1" } });
  });
  await page.route(/\/kyc\/didit\/complete$/, (r) => { verified = true; return r.fulfill({ json: { status: "Approved", verified } }); });
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  await page.goto("/market");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("button", { name: "Create a new wallet" }).click();
  await page.getByTestId("wallet-button").click({ timeout: 120_000 });
  await expect(page.getByTestId("id-check")).toHaveText("Verify your ID (one time)");
  await page.getByTestId("id-check").click();
  await expect(page.getByRole("heading", { name: "ID verified" })).toBeVisible();
  expect(asked).toMatch(/^C[A-Z2-7]{55}$/); // the wallet's own address, not a deal
  await page.getByRole("link", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/market$/);
  await page.getByTestId("wallet-button").click();
  await expect(page.getByTestId("id-check")).toHaveText("ID verified for this wallet");
});
