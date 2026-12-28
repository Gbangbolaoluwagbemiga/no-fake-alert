import { expect, test } from "@playwright/test";

/** The bot's side is stubbed: a real one needs a person to tap Start. The API's own tests cover linking. */
test("connecting Telegram opens the app, never a blank tab, and shows when the chat is linked", async ({ page, context }) => {
  const code = "abcdefghijklmnopqrstuvwx";
  let state = "pending", unlinked = false;
  await page.route(/\/telegram\/link(\/.*)?$/, async (r) => {
    const u = r.request().url();
    if (u.endsWith("/unlink")) { unlinked = true; state = "expired"; return r.fulfill({ json: { state } }); }
    if (u.endsWith(code)) return r.fulfill({ json: { state } });
    return r.fulfill({ json: { url: `https://t.me/noFakeAlertBot?start=${code}`, appUrl: `tg://resolve?domain=noFakeAlertBot&start=${code}`, code, bot: "noFakeAlertBot", expiresInSecs: 600 } });
  });
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  await page.goto("/market");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("button", { name: "Create a new wallet" }).click();
  await page.getByTestId("wallet-button").click({ timeout: 120_000 });
  await page.getByTestId("telegram-link").click();
  const dialog = page.getByTestId("telegram-dialog");
  await dialog.getByRole("button", { name: "Connect Telegram" }).click();
  await expect(dialog.getByTestId("telegram-app")).toHaveAttribute("href", `tg://resolve?domain=noFakeAlertBot&start=${code}`);
  await expect(dialog.getByTestId("telegram-copy")).toContainText(`/start ${code}`);
  await expect(dialog.getByRole("img", { name: /QR code/ })).toBeVisible();
  expect(context.pages()).toHaveLength(1);
  await expect(page).toHaveURL(/\/market$/);
  // On a phone nothing may run past the window's edge.
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await dialog.evaluate((d) => d.scrollWidth - d.clientWidth)).toBeLessThanOrEqual(0);
  state = "linked"; // the person taps Start
  await expect(dialog.getByTestId("telegram-linked")).toBeVisible({ timeout: 10_000 });
  await dialog.getByRole("button", { name: "Disconnect" }).click();
  await expect(dialog.getByRole("button", { name: "Connect Telegram" })).toBeVisible();
  expect(unlinked).toBe(true);
});
