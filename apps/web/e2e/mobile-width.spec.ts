import { expect, test } from "@playwright/test";

const PAGES = ["/", "/platforms", "/banks", "/market", "/verify", "/proofs", "/stats", "/developers", "/merchant", "/testbank", "/fund", "/deal/13"];

// Wide content (code samples, hashes) must scroll or shrink inside its own box. When it widens the
// page instead, the whole site slides sideways on a phone, which is how most traders open it.
test("@mobile no page scrolls sideways on a phone", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const widths = await Promise.all(PAGES.map(async (path) => {
    const page = await context.newPage();
    await page.goto(path);
    if (path === "/banks") await expect(page.getByText("key_hash").first()).toBeVisible();
    await page.waitForTimeout(3000); // chain data fills in after load
    return [path, await page.evaluate(() => document.documentElement.scrollWidth)] as const;
  }));
  await context.close();
  expect(widths.filter(([, w]) => w > 390)).toEqual([]);
});
