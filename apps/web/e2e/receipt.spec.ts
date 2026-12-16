import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import { reader } from "@nofakealert/sdk";

/** Shareable receipt (CLAUDE.md 4.10 #4): a released deal's page downloads a one-page PDF of what was proven. */
test("proof receipt downloads as a PDF for a deal released by proof", async ({ page }) => {
  // Find a recent deal released by a proof (it has a nullifier).
  const deals = await reader().recentDeals(40);
  const d = deals.find((x) => x.state === 3 && x.nullifiers.length > 0);
  test.skip(!d, "no released deal on this escrow yet");
  await page.goto(`/proof/${d!.id}`);
  await expect(page.getByText("VERIFIED").first()).toBeVisible({ timeout: 30_000 });
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download PDF" }).click()]);
  expect(download.suggestedFilename()).toBe(`nfa-receipt-deal-${d!.id}.pdf`);
  const bytes = readFileSync((await download.path())!);
  expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
  const pdf = await PDFDocument.load(bytes);
  expect(pdf.getPageCount()).toBe(1);
  expect(pdf.getTitle()).toBe(`No Fake Alert proof receipt, deal #${d!.id}`);
});
