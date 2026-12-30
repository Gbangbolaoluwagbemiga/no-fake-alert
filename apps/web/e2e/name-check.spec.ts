import { expect, test } from "@playwright/test";
import { reader } from "@nofakealert/sdk";

const API = "https://api-production-01a06e64.up.railway.app";
const LIVE = /vercel\.app/.test(process.env.E2E_BASE_URL ?? "");

/**
 * T19 on testnet, as a person sees it. It needs a verified name, and Didit needs a person's ID, so
 * it runs on the local stack, whose labelled mock takes a typed name. With that name, a payment from another holder's account is held and the page says so next to
 * the button; paying from the buyer's own account then releases the USDC.
 */
test("a payment from someone else's account is held and explained, then the buyer's own releases (T19)", async ({ page, context }) => {
  test.skip(LIVE, "the live site takes only a real ID");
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

test("the live site takes no typed name: only a real ID check counts", async ({ request }) => {
  test.skip(!LIVE, "a local run without Didit keys offers the labelled mock");
  const address = `C${"A".repeat(55)}`;
  expect(await (await request.get(`${API}/kyc/${address}`)).json()).toMatchObject({ verified: false, provider: "didit", mock: false, offers: { mock: false, didit: true } });
  const typed = await request.post(`${API}/kyc/mock`, { data: { address, fullName: "Ada Testbuyer" } });
  expect(typed.status()).toBe(409);
  expect(await typed.json()).toEqual({ error: "Mock KYC is disabled on this server." });
});
