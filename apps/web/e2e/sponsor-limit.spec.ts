import { expect, test } from "@playwright/test";

// The fee sponsor limits how much one connection can use. The reason and the wait have to stay on
// screen: when they were a 4-second toast, the dialog left behind looked like a sign-in that hangs.
test("when the fee sponsor refuses a new wallet, the reason stays in the dialog", async ({ page, context }) => {
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  let refusal = { status: 429, message: "Sponsorship limit reached. Try again in 1500s." };
  await page.route(/\/relayer$/, (r) => r.fulfill({
    status: refusal.status, json: { success: false, error: "POOL_CAPACITY", message: refusal.message },
    headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" },
  }));
  await page.goto("/market");
  await page.getByRole("button", { name: "Sign in" }).click();
  const dialog = page.getByRole("dialog");
  const create = dialog.getByRole("button", { name: "Create a new wallet" });
  await create.click();
  await expect(dialog.getByRole("alert")).toHaveText(refusal.message, { timeout: 60_000 });
  await expect(create).toBeEnabled();
  await page.waitForTimeout(8_000);
  await expect(dialog.getByRole("alert")).toHaveText(refusal.message);

  refusal = { status: 503, message: "Relayer disabled." };
  await create.click();
  await expect(dialog.getByRole("alert")).toHaveText(refusal.message, { timeout: 60_000 });
});
