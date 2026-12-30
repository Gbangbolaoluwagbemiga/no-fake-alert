import { expect, test } from "@playwright/test";
import EVIDENCE from "../../../deployments/real-bank-evidence.json";

test("spot the fake: the browser checks both signatures, and exactly one alert is genuine", async ({ page }) => {
  await page.goto("/");
  const game = page.getByTestId("spot-the-fake");
  await expect(game.getByText("our fictional bank")).toBeVisible();
  for (const answer of ["I trust alert A", "I trust alert B", "Skip, show me"]) {
    await game.getByRole("button", { name: answer }).click();
    await expect(game.getByText("Signature valid")).toHaveCount(1);
    await expect(game.getByText("Signature broken")).toHaveCount(1);
    await expect(game.getByText("our fictional bank")).toBeVisible();
    await game.getByRole("button", { name: "Again" }).click();
  }
});

test("spot the fake: the stamps come from the check, so without the bank's key nothing is called genuine", async ({ browser }) => {
  // The offline cache answers before page.route can, so it is off here.
  const page = await browser.newPage({ serviceWorkers: "block" });
  await page.route("**/circuits/testbank-nfa2026.pem", (r) => r.fulfill({ status: 404 }));
  await page.goto("/");
  await page.getByRole("button", { name: "Skip, show me" }).click();
  await expect(page.getByText("The check couldn't load. Please try again.")).toBeVisible();
  await expect(page.getByText("GENUINE")).toHaveCount(0);
});

test("the home page lists every real transfer with its transactions", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("real-transfer")).toHaveCount(EVIDENCE.transfers.length);
  for (const { tx } of EVIDENCE.transfers.flatMap((t) => t.proofs)) await expect(page.locator(`a[href*="${tx}"]`)).toHaveCount(1);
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
