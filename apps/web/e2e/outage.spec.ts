import { expect, test } from "@playwright/test";

// A trader reads "No proof releases yet" as a fact about the market. If Stellar can't be reached,
// the page has to say that instead of showing an empty list.
test("when Stellar can't be reached, pages say so instead of looking empty", async ({ browser }) => {
  const context = await browser.newContext();
  await context.route(/soroban-testnet|horizon-testnet/, (r) => r.abort());
  await Promise.all(["/proofs", "/disputes", "/arbiter", "/banks", "/market", "/stats"].map(async (path) => {
    const page = await context.newPage();
    await page.goto(path);
    await expect(page.getByRole("alert").filter({ hasText: "Couldn't load" }), path).toBeVisible({ timeout: 60_000 });
    // Pages retry on a timer; the message must stay up while they do.
    for (let i = 0; i < 10; i++) { await page.waitForTimeout(1000); await expect(page.getByRole("alert").filter({ hasText: "Couldn't load" }), path).toBeVisible({ timeout: 100 }); }
    await expect(page.getByText(/No proof releases yet|No claims or disputes yet|No open disputes right now/), path).toHaveCount(0);
  }));
  await context.close();
});

test("a reply the page can't use shows an error with a retry, and the menu stays", async ({ page }) => {
  await page.route(/\/stats\/(offchain|origin)/, (r) => r.fulfill({ json: { unexpected: true }, headers: { "access-control-allow-origin": "*" } }));
  await page.goto("/stats");
  await expect(page.getByRole("heading", { name: "This page hit a problem" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
});
