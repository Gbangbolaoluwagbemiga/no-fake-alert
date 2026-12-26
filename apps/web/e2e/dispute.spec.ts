import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { reader } from "@nofakealert/sdk";

const API = process.env.E2E_API_URL ?? "https://api-production-01a06e64.up.railway.app";

async function passkey(page: Page, context: BrowserContext) {
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
}

/** Passkey buyer opens a desk deal, proves a TestBank debit alert in the browser and claims it. */
async function claimWithDebit(page: Page, context: BrowserContext) {
  await passkey(page, context);
  await page.goto("/market");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("button", { name: "Create a new wallet" }).click();
  await expect(page.getByText("Wallet created")).toBeVisible({ timeout: 120_000 });
  await page.locator("text=NFA Demo Desk").locator("xpath=ancestor::div[contains(@class,'rounded-3xl')][1]").filter({ hasText: "/ USDC" }).getByRole("button", { name: "Buy" }).click();
  await page.getByLabel("You get").fill("4");
  await page.getByRole("button", { name: "Lock USDC and open deal" }).click();
  await page.waitForURL(/\/deal\/\d+/, { timeout: 120_000 });
  const dealId = BigInt(/\/deal\/(\d+)/.exec(page.url())![1]!);
  const payer = (await reader().deal(dealId)).payer;
  // Test USDC for the bond (the faucet sends to the smart account; no trustline needed).
  const fr = await fetch(`${API}/faucet`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address: payer }) });
  expect(fr.ok, `faucet: ${fr.status} ${await fr.clone().text()}`).toBe(true);

  await page.getByRole("button", { name: "Get my TestBank debit alert" }).click();
  await expect(page.getByText("Debit alert received")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Prove it and claim" }).click();
  await expect(page.getByText("Payment claimed with a debit proof")).toBeVisible({ timeout: 240_000 });
  expect((await reader().deal(dealId)).state).toBe(1);
  return { dealId, payer };
}

test("T15/T17/T25: debit proof, Teller auto-flags, payer matches the bond, reveals the session ID, arbiter rules for the payer", async ({ page, context }) => {
  test.setTimeout(900_000);
  const { dealId } = await claimWithDebit(page, context);

  // The desk's Teller sees no credit and flags "not received" (bond from its reserve).
  await expect(page.getByText("In dispute", { exact: true }).first()).toBeVisible({ timeout: 420_000 });
  await page.getByRole("button", { name: /^Match .* USDC$/ }).click();
  await expect(page.getByText("Bond matched. An arbiter has been assigned.")).toBeVisible({ timeout: 120_000 });

  await page.getByPlaceholder(/Paid from my/).fill("Paid from my TestBank app; debit alert proven on-chain.");
  await page.getByRole("button", { name: "Submit evidence" }).click();
  await expect(page.getByText("Evidence recorded: its hash is on-chain")).toBeVisible({ timeout: 120_000 });

  await page.goto("/arbiter");
  const card = page.locator(`text=Deal #${dealId}`).locator("xpath=ancestor::div[contains(@class,'rounded-3xl')][1]");
  await expect(card.getByText("matches the debit proof")).toBeVisible({ timeout: 60_000 });
  await expect(card.getByText("hash on-chain")).toBeVisible();
  await card.getByRole("button", { name: "Rule for the payer" }).click();
  await expect(page.getByText(/Ruling for the payer: done/)).toBeVisible({ timeout: 120_000 });

  const d = await reader().deal(dealId);
  expect(d.state).toBe(5);
  await page.goto(`/deal/${dealId}`);
  await expect(page.getByText(/Dispute resolved: Payer won/)).toBeVisible({ timeout: 60_000 });
});

test("T29/T37: after an auto-flag, a late genuine credit releases to the payer and closes the dispute", async ({ page, context }) => {
  test.setTimeout(900_000);
  const { dealId } = await claimWithDebit(page, context);
  await expect(page.getByText("In dispute", { exact: true }).first()).toBeVisible({ timeout: 420_000 });
  await page.getByRole("button", { name: /Get ₦200,000 test naira/ }).click();
  await expect(page.getByTestId("testbank-balance")).toHaveText(/₦200,000/);
  await page.getByRole("button", { name: /^Send ₦/ }).click();
  await expect(page.getByTestId("testbank-balance")).not.toHaveText(/₦200,000\.00$/);
  await expect(page.getByText("Proof receipt")).toBeVisible({ timeout: 240_000 });
  expect((await reader().deal(dealId)).state).toBe(3);
});
