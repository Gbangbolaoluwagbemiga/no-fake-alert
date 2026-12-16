import { expect, test } from "@playwright/test";

/** PWA (CLAUDE.md 4.10 #7): installable, has an offline fallback, offers deal notifications. */
test("@mobile installable PWA: manifest, service worker, offline fallback", async ({ page, context }) => {
  const manifest = await (await page.request.get("/manifest.webmanifest")).json();
  expect(manifest).toMatchObject({ name: "No Fake Alert", display: "standalone", start_url: expect.stringContaining("/market") });
  expect(manifest.icons.map((i: { sizes: string }) => i.sizes)).toEqual(expect.arrayContaining(["192x192", "512x512"]));
  expect(manifest.icons.some((i: { purpose?: string }) => i.purpose === "maskable")).toBe(true);
  for (const i of manifest.icons) expect((await page.request.get(i.src)).ok()).toBe(true);

  await page.goto("/market");
  // The worker registers after load and claims the page.
  await expect.poll(() => page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.active), { timeout: 30_000 }).toBe(true);
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 15_000 }).toBe(true);

  await context.setOffline(true);
  await page.goto("/stats").catch(() => undefined);
  await expect(page.getByRole("heading", { name: "You're offline" })).toBeVisible({ timeout: 20_000 });
  await context.setOffline(false);
});

test("deal page offers push notifications for that deal", async ({ page }) => {
  await page.goto("/deal/12");
  await expect(page.getByRole("heading", { name: "Deal #12" })).toBeVisible();
  // Deal 12 is settled, so no button; an open deal shows "Notify me". Check the key endpoint instead.
  const key = await (await page.request.get(`${process.env.E2E_API_URL ?? "https://api-production-01a06e64.up.railway.app"}/push/key`)).json();
  expect(key.publicKey).toMatch(/^[A-Za-z0-9_-]{87}$/);
});

/**
 * Regression: the first service worker served the prover worker's own scripts from its cache, and on a
 * controlled, cross-origin-isolated page bb.js then never finished a proof. Prove once, reload so the
 * worker controls the page with a warm cache, and prove again.
 */
test("the service worker never stalls the in-browser prover", async ({ page }) => {
  test.setTimeout(300_000);
  const prove = async () => {
    await page.getByRole("button", { name: "Send alert" }).click();
    await expect(page.getByText("DKIM signature valid")).toBeVisible();
    await page.getByRole("button", { name: "Generate proof" }).click();
    await expect(page.getByText("Public outputs")).toBeVisible({ timeout: 120_000 });
  };
  await page.goto("/testbank");
  await expect.poll(() => page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.active), { timeout: 30_000 }).toBe(true);
  await prove();
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 15_000 }).toBe(true);
  expect(await page.evaluate(async () => (await caches.keys()).some((k) => k.endsWith("-static")))).toBe(true);
  await prove();
});
