import { expect, test } from "@playwright/test";
import { reader } from "@nofakealert/sdk";

/**
 * The second app on verify_naira_payment, end to end on testnet: a passkey donor pledges
 * (fees sponsored), TestBank sends the school a DKIM-signed credit alert, the school's Teller
 * proves it and the match fund pays the school matched USDC. Nothing is trusted but the proof.
 */
test("match fund: passkey donor pledges, the school's proven credit alert unlocks matched USDC", async ({ page, context }) => {
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });

  await page.goto("/fund");
  await expect(page.getByRole("heading", { name: "Naira Match Fund" })).toBeVisible();
  await expect(page.getByText("USDC matched")).toBeVisible({ timeout: 60_000 });
  const before = await (await page.request.get(`${process.env.E2E_API_URL ?? "https://api-production-01a06e64.up.railway.app"}/fund`)).json() as { campaignId: number; school: { address: string } };
  const campaign0 = await reader().campaign(before.campaignId);

  await page.getByRole("button", { name: "Sign in" }).first().click();
  await page.getByPlaceholder(/Ada/).fill("e2e donor");
  await page.getByRole("button", { name: "Create a new wallet" }).click();
  await expect(page.getByText("Wallet created")).toBeVisible({ timeout: 120_000 });

  await page.getByLabel("Amount in naira").fill("16000");
  await page.getByRole("button", { name: "Pledge" }).click();
  await expect(page.getByText("Pledge recorded")).toBeVisible({ timeout: 120_000 });
  const checkout = page.getByRole("region", { name: "Pay with Naira" });
  await expect(checkout.getByText("₦16,000.00").first()).toBeVisible();
  await expect(checkout.getByText(/^NFA-[A-Z0-9]{6}$/)).toBeVisible();

  await page.getByRole("button", { name: /Get ₦200,000 test naira/ }).click();
  await expect(page.getByTestId("testbank-balance")).toHaveText(/₦200,000/);
  await checkout.getByRole("button", { name: "Pay with TestBank (demo)" }).click();
  await expect(checkout.getByText("Payment proven on Stellar.")).toBeVisible({ timeout: 180_000 });
  await expect(checkout.getByText(/matched 10\.00 USDC/)).toBeVisible();

  const after = await reader().campaign(before.campaignId);
  expect(after.donations).toBe(campaign0.donations + 1);
  expect(after.matched_total - campaign0.matched_total).toBe(100_000_000n); // ₦16,000 at ₦1,600/USDC, 1:1
});
