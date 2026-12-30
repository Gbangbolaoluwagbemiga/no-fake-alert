import { expect, test } from "@playwright/test";

const PAGES = ["/", "/platforms", "/banks", "/market", "/verify", "/proofs", "/stats", "/developers", "/merchant", "/testbank", "/fund", "/deal/0"];

// Wide content (code samples, hashes) must scroll or shrink inside its own box. When it widens the
// page instead, the whole site slides sideways on a phone, which is how most traders open it.
for (const width of [320, 390]) test(`@mobile no page scrolls sideways or cuts its boxes off on a ${width}px phone`, async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width, height: 844 } });
  const found = await Promise.all(PAGES.map(async (path) => {
    const page = await context.newPage();
    await page.goto(path);
    if (path === "/banks") await expect(page.getByText("key_hash").first()).toBeVisible();
    await page.waitForTimeout(3000); // chain data fills in after load
    return page.evaluate((at) => {
      const out = document.documentElement.scrollWidth > innerWidth ? [`${at}: page is ${document.documentElement.scrollWidth}px wide`] : [];
      // A box can also be cut off by a parent that hides its overflow, which the page's width doesn't show.
      for (const e of document.querySelectorAll("main button, main input, main [class*='rounded-3xl'], main h1, main h2, main p")) {
        const { right, width: w } = e.getBoundingClientRect();
        if (w && right > innerWidth && !e.closest("pre, [class*='overflow-x-auto']")) out.push(`${at}: "${(e.textContent ?? "").slice(0, 40)}" ends at ${Math.round(right)}px`);
      }
      // Text can also spill out of a small box while the box itself fits.
      for (const e of document.querySelectorAll<HTMLElement>("main div, main p, main button, main h1, main h2, main h3")) {
        if (e.children.length || !e.textContent?.trim() || getComputedStyle(e).overflowX !== "visible" || e.closest("pre, [class*='overflow-x-auto'], [aria-hidden='true']")) continue;
        if (e.clientWidth && e.scrollWidth > e.clientWidth + 1) out.push(`${at}: "${e.textContent.slice(0, 40)}" spills out of its box by ${e.scrollWidth - e.clientWidth}px`);
      }
      return out;
    }, path);
  }));
  await context.close();
  expect(found.flat()).toEqual([]);
});
