import { expect, test } from "@playwright/test";
import { reader } from "@nofakealert/sdk";

/**
 * T19 on testnet, as a person sees it: with a verified name (the labelled mock here, since Didit
 * needs a real ID), a payment from another holder's account is held and the page says so next to
 * the button; paying from the buyer's own account then releases the USDC.
 */
test("a payment from someone else's account is held and explained, then the buyer's own releases (T19)", async ({ page, context }) => {
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  await page.goto("/market");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("button", { name: "Create a new wallet" }).click();
  await expect(page.getByText("Wallet created")).toBeVisible({ timeout: 120_000 });
  await page.locator("text=NFA Demo Desk").locator("xpath=ancestor::div[contains(@class,'rounded-3xl')][1]").filter({ hasText: "/ USDC" }).getByRole("button", { name: "Buy" }).click();
  await page.getByLabel("You get").fill("1");
  await page.getByRole("button", { name: "Lock USDC and open deal" }).click();
  await page.waitForURL(/\/deal\/\d+/, { timeout: 120_000 });
  const dealId = BigInt(/\/deal\/(\d+)/.exec(page.url())![1]!);

  await page.getByLabel("Your full name").fill("Ada Grace Testbuyer");
  await page.getByRole("button", { name: "Verify", exact: true }).click();
  await page.getByRole("button", { name: /Get ₦200,000 test naira/ }).click();
  await expect(page.getByTestId("testbank-balance")).toHaveText(/₦200,000/);

  await page.getByRole("button", { name: "Pay from someone else's account instead" }).click();
  await expect(page.getByTestId("name-held")).toContainText("it came from someone else's account", { timeout: 90_000 });
  await expect(page.getByText("Held: the sender's name doesn't match")).toBeVisible();
  expect((await reader().deal(dealId)).state).toBe(0); // nothing released

  await page.getByRole("button", { name: /^Send ₦/ }).click();
  await expect(page.getByTestId("name-held")).toBeHidden({ timeout: 30_000 });
  await expect(page.getByText("Proof receipt")).toBeVisible({ timeout: 180_000 });
  expect((await reader().deal(dealId)).state).toBe(3);
});
