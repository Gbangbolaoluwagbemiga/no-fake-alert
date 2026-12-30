import { expect, test } from "@playwright/test";

/** Pidgin English (CLAUDE.md 4.10 #6): one tap switches the main path; the choice is remembered. */
test("@mobile switches between English and Pidgin, and remembers the choice", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Make bank transfers provable.");
  await page.getByRole("button", { name: "Language" }).first().click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Make bank transfer get proof.");
  await expect(page.getByText("Any Stellar contract fit check am.")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "pcm");

  await page.goto("/market");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Buy USDC. Pay naira. Collect proof.");
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Buy USDC. Pay naira. Collect proof.");

  await page.getByRole("button", { name: "Language" }).first().click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Buy USDC. Pay naira. Get proof.");
});
