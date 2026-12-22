import { expect, test } from "@playwright/test";

test.describe("Verify an alert (traders on any platform)", () => {
  test("a forged alert is stopped before anything can be proven", async ({ page }) => {
    await page.goto("/verify");
    await page.getByRole("switch").click();
    await page.getByRole("button", { name: "Get a TestBank alert" }).click();
    await expect(page.getByTestId("dkim-verdict")).toContainText("FORGED", { timeout: 30_000 });
    await expect(page.getByRole("button", { name: "Make the proof" })).toBeDisabled();
  });

  test("a payer proves a debit alert in the browser, publishes a receipt, and the receipt re-checks on Stellar", async ({ page }) => {
    test.setTimeout(420_000);
    await page.goto("/verify");
    await page.getByRole("button", { name: "Get a TestBank alert" }).click();
    await expect(page.getByTestId("dkim-verdict")).toContainText("Signed by TestBank", { timeout: 30_000 });

    // From here on, no request may carry the email: only the proof and its public outputs leave.
    const bodies: string[] = [];
    page.on("request", (r) => bodies.push(`${r.url()}\n${r.postData() ?? ""}`));
    await page.getByRole("button", { name: "Make the proof" }).click();
    await page.getByRole("button", { name: "Publish the receipt" }).click({ timeout: 300_000 });
    await expect(page.getByTestId("receipt-ready")).toBeVisible({ timeout: 60_000 });
    for (const b of bodies) {
      expect(b).not.toContain("DKIM-Signature");
      expect(b).not.toContain("you@example.com");
    }

    await page.getByRole("link", { name: "Open the receipt" }).click();
    await page.waitForURL(/\/r\/[0-9a-f]{20}$/);
    const verdict = page.getByTestId("receipt-verdict");
    // A TestBank receipt must never read as a real payment: anyone can make a TestBank alert.
    await expect(verdict).toContainText("Demo receipt (TestBank): not proof of a real payment", { timeout: 60_000 });
    await expect(verdict).not.toContainText("Genuine bank alert");
    await expect(page.getByTestId("demo-bank-note")).toContainText("Never release real money");
    await expect(verdict).toContainText("₦50,013.00");
    await expect(verdict).toContainText("sent to");
    await expect(verdict).toContainText("****3456");
    await expect(page.getByText("This is the only receipt made from this alert")).toBeVisible();
  });

  test("an unknown receipt id says so", async ({ page }) => {
    await page.goto("/r/0123456789abcdef0123");
    await expect(page.getByText("No such receipt.")).toBeVisible({ timeout: 30_000 });
  });
});

test("landing shows the real GTBank transfer with a link to its verify tx", async ({ page }) => {
  await page.goto("/");
  const s = page.locator("#real-bank");
  await expect(s.getByRole("heading", { name: /real GTBank transfer/ })).toBeVisible();
  await expect(s.locator('a[href$="f48f8dceb49974b2ac54f1904038528e7096034f9030f343bdd76f5c430b4b83"]')).toBeVisible();
});
