import { expect, test } from "@playwright/test";
import EVIDENCE from "../../../deployments/real-bank-evidence.json";

test("the home page alert: the browser checks the bank's signature after every edit", async ({ page }) => {
  await page.goto("/");
  const alert = page.getByTestId("live-alert");
  const amount = alert.getByLabel(/Amount received/);
  await expect(alert.getByText("Signature valid")).toBeVisible();
  await expect(alert.getByText("our fictional bank")).toBeVisible();
  await amount.fill("500,001.00");
  await expect(alert.getByText("Signature broken")).toBeVisible();
  // Typing the signed amount back makes it valid again, so the answer comes from the check, not from "was it touched".
  await amount.fill("500,000.00");
  await expect(alert.getByText("Signature valid")).toBeVisible();
  await amount.fill("5");
  await alert.getByRole("button", { name: "Undo" }).click();
  await expect(amount).toHaveValue("500,000.00");
  await expect(alert.getByText("Signature valid")).toBeVisible();
});

test("the home page alert: without the bank's key nothing is called valid", async ({ browser }) => {
  // The offline cache answers before page.route can, so it is off here.
  const page = await browser.newPage({ serviceWorkers: "block" });
  await page.route("**/circuits/testbank-nfa2026.pem", (r) => r.fulfill({ status: 404 }));
  await page.goto("/");
  await expect(page.getByText("The check couldn't load")).toBeVisible();
  await expect(page.getByText("Signature valid")).toHaveCount(0);
});

test("the home page lists every real transfer with its transactions", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("real-transfer")).toHaveCount(EVIDENCE.transfers.length);
  for (const { tx } of EVIDENCE.transfers.flatMap((t) => t.proofs)) await expect(page.locator(`a[href*="${tx}"]`)).toHaveCount(1);
});

test("the home page's first screen links straight to the real transfers", async ({ page }) => {
  await page.goto("/");
  const link = page.getByRole("link", { name: `${EVIDENCE.transfers.length} real bank transfers` });
  await expect(link).toBeInViewport();
  await link.click();
  await expect(page.getByRole("heading", { name: "Proven with real money from real banks" })).toBeInViewport();
});

test("the home page names every attack: tap a square to see what stops it", async ({ page }) => {
  await page.goto("/");
  const shown = page.getByTestId("threat");
  await expect(shown).toContainText("One digit edited");
  await page.getByRole("button", { name: /^T7:/ }).click();
  await expect(shown).toContainText("Same email, two deals");
  await expect(shown).toContainText("each alert settles once");
});

// The page once asked Stellar's public server for every recent deal, over 2,000 requests in 40
// seconds, and the number it wanted never arrived.
test("the home page loads its on-chain number without flooding Stellar", async ({ page }) => {
  let asked = 0;
  page.on("request", (r) => { if (r.url().includes("soroban-testnet")) asked++; });
  await page.goto("/");
  const tile = page.getByText("Reference-market trades proven (on-chain)").locator("..");
  await tile.scrollIntoViewIfNeeded();
  await expect(tile).toContainText(/\d/, { timeout: 40_000 });
  await page.waitForTimeout(15_000);
  expect(asked).toBeLessThan(250);
  test.info().annotations.push({ type: "requests", description: String(asked) });
  console.log(`requests to Stellar: ${asked}`);
});
