import { expect, test } from "@playwright/test";
import { reader } from "@nofakealert/sdk";

const API = process.env.E2E_API_URL ?? "https://api-production-01a06e64.up.railway.app";

/**
 * The sell direction, end to end on testnet: a passkey seller locks USDC in a deal that names
 * their own TestBank account (T34). The desk pays naira and proves its debit alert on-chain
 * (claim_paid). The seller then proves their own credit alert in the browser, with a salt that
 * never left the page, and that proof releases the USDC to the desk.
 */
test("sell flow: passkey seller locks USDC, the desk proves its debit, the seller's own alert releases", async ({ page, context }) => {
  test.setTimeout(600_000);
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  const sell = (await (await fetch(`${API}/sell`)).json()) as { ready: boolean; adId: number };
  expect(sell.ready).toBe(true);

  await page.goto("/market");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("button", { name: "Create a new wallet" }).click();
  await expect(page.getByText("Wallet created")).toBeVisible({ timeout: 120_000 });

  await page.getByRole("tab", { name: "Sell USDC" }).click();
  await page.locator("text=NFA Demo Desk").locator("xpath=ancestor::div[contains(@class,'rounded-3xl')][1]").getByRole("button", { name: "Sell" }).click();
  await expect(page.getByText(/Paid to your TestBank demo account \*\*\*\*\d{4}/)).toBeVisible();
  // A new wallet has no USDC: the dialog says so and offers the faucet.
  await page.getByLabel("You lock").fill("3");
  await expect(page.getByText("Your wallet has 0.00 USDC")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Get test USDC" }).click();
  await expect(page.getByText("test USDC sent to your wallet")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("Your wallet has 0.00 USDC")).toBeHidden({ timeout: 30_000 });
  await page.getByRole("button", { name: "Lock USDC and open deal" }).click();
  await page.waitForURL(/\/deal\/\d+/, { timeout: 120_000 });
  const dealId = BigInt(/\/deal\/(\d+)/.exec(page.url())![1]!);
  const opened = await reader().deal(dealId);
  expect(opened.side).toBe(1);
  expect(opened.locker).toMatch(/^C/);

  await expect(page.getByText("You're the seller")).toBeVisible();
  await expect(page.getByText("The merchant proved they paid")).toBeVisible({ timeout: 240_000 });
  await expect(page.getByText(/TestBank Credit: NGN/)).toBeVisible();
  expect((await reader().deal(dealId)).state).toBe(1);

  await page.getByRole("button", { name: "Prove my alert and release" }).click();
  await expect(page.getByText("You sold")).toBeVisible({ timeout: 240_000 });
  expect((await reader().deal(dealId)).state).toBe(3);
});
