import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

test.describe("Verify an alert (traders on any platform)", () => {
  test("a forged alert is stopped before anything can be proven", async ({ page }) => {
    await page.goto("/verify");
    await page.getByRole("switch").click();
    await page.getByRole("button", { name: "Create a demo alert (no upload needed)" }).click();
    await expect(page.getByTestId("demo-alert-note")).toContainText("No money moved");
    await expect(page.getByTestId("dkim-verdict")).toContainText("FORGED", { timeout: 30_000 });
    await expect(page.getByRole("button", { name: "Make the proof" })).toBeDisabled();
  });

  test("a payer proves a debit alert in the browser, publishes a receipt, and the receipt re-checks on Stellar", async ({ page }) => {
    test.setTimeout(420_000);
    await page.goto("/verify");
    await page.getByRole("button", { name: "Create a demo alert (no upload needed)" }).click();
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

  test("an email claiming to be from Opay is recognised, but not without Opay's own signature", async ({ page }) => {
    // The fictional Opay-layout fixture, relabelled as Opay: signed by our test key, not by Opay's.
    const eml = readFileSync(join(__dirname, "../../../fixtures/testbank/layoutpay/debit-50013.eml"), "utf8").replaceAll("layoutpay.test", "opay-nigeria.com");
    await page.goto("/verify");
    await page.getByRole("tab", { name: "Use my email" }).click();
    await page.locator('input[type="file"]').setInputFiles({ name: "alert.eml", mimeType: "message/rfc822", buffer: Buffer.from(eml) });
    await expect(page.getByText("Transfer Successful", { exact: true })).toBeVisible();
    await expect(page.getByText("signed by opay-nigeria.com")).toBeVisible();
    await expect(page.getByTestId("dkim-verdict")).toContainText("FORGED");
    await expect(page.getByRole("button", { name: "Make the proof" })).toBeDisabled();
  });

  test("an alert from a bank that isn't supported yet can be checked, and never reads as a real payment", async ({ page }) => {
    const root = join(__dirname, "../../../fixtures/testbank/layoutpay");
    const key = readFileSync(join(root, "layoutpay-test-key.public.pem"), "utf8").replace(/-----[^-]+-----|\s/g, "");
    // The fixture's domain doesn't exist, so its public DNS record is served here.
    await page.route("https://cloudflare-dns.com/**", (r) => r.fulfill({ json: { Answer: [{ type: 16, data: `"v=DKIM1; p=${key.slice(0, 200)}" "${key.slice(200)}"` }] }, headers: { "access-control-allow-origin": "*" } }));
    const sent: string[] = [];
    page.on("request", (r) => sent.push(`${r.url()}\n${r.postData() ?? ""}`));
    await page.goto("/verify");
    await page.getByRole("tab", { name: "Use my email" }).click();
    await expect(page.getByTestId("banks-to-test")).toContainText("Moniepoint");
    await page.locator('input[type="file"]').setInputFiles(join(root, "debit-50013.eml"));
    await page.getByRole("button", { name: "Check if this bank can be added" }).click();
    await expect(page.getByTestId("bank-check")).toContainText("This bank can probably be added");
    await expect(page.getByTestId("bank-check-warning")).toContainText("doesn't say the payment is real");
    await expect(page.getByRole("button", { name: "Make the proof" })).toBeDisabled();
    const report = await page.getByTestId("bank-check-report").innerText();
    for (const secret of ["50,013", "@", "Transfer Successful", "0123453456"]) expect(report).not.toContain(secret);
    for (const s of sent) expect(s).not.toContain("DKIM-Signature");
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
