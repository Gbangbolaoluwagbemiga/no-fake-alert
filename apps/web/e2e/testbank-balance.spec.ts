import { expect, test } from "@playwright/test";

/** The API is stubbed here so the slow, older balance read always lands after the top-up. */
test("a balance read that started before the top-up can't put ₦0 back on screen", async ({ page }) => {
  const account = (balanceKobo: string) => ({ number: "1234567890", name: "TESTBANK CUSTOMER", balanceKobo, txs: [] });
  const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
  let staleReadSent = false;
  test.setTimeout(60_000);
  // The page needs its platforms; relayed so a local build can use an API that doesn't allow its origin.
  await page.route(/\/demo\/platforms$/, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), ...headers } });
  });
  await page.route(/\/testbank\/accounts(\/me|\/faucet)?$/, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (path.endsWith("/faucet")) return route.fulfill({ headers, json: { account: account("20000000") } });
    if (path.endsWith("/me")) {
      await new Promise((r) => setTimeout(r, 1_500));
      await route.fulfill({ headers, json: { account: account("0") } });
      staleReadSent = true;
      return;
    }
    return route.fulfill({ headers, json: { token: "t".repeat(43), account: account("0") } });
  });

  await page.goto("/platforms");
  await page.getByRole("button", { name: /Get ₦200,000 test naira/ }).click();
  const balance = page.getByTestId("testbank-balance");
  await expect(balance).toHaveText(/₦200,000/);
  await expect.poll(() => staleReadSent).toBe(true);
  await page.waitForTimeout(500);
  await expect(balance).toHaveText(/₦200,000/);
});
