import { expect, test } from "@playwright/test";

const API = process.env.E2E_API_URL ?? "https://api-production-01a06e64.up.railway.app";

/** Signs a TestBank alert through the API so the test can feed a wrong one to the wizard. */
async function alert(to: string, tamper = false) {
  const r = await fetch(`${API}/testbank/alert`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ to, amountKobo: "100", last4: "4242", senderName: "SETUP TEST", narration: "SETUP CHECK", tamper }),
  });
  return ((await r.json()) as { eml: string }).eml;
}

test("onboarding refuses an alert sent to another inbox, or edited after signing, and keeps ads locked", async ({ page, context }) => {
  test.setTimeout(240_000);
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  await page.goto("/merchant");
  await page.getByRole("button", { name: "Sign in" }).first().click();
  await page.getByRole("button", { name: "Create a new wallet" }).click();
  await expect(page.getByText("Your desk")).toBeVisible({ timeout: 120_000 });

  const inbox = `onboard.${Date.now()}@example.com`;
  await page.getByLabel("Alert inbox (your bank emails it)").fill(inbox);
  await page.getByLabel("Account last 4").fill("4242");
  await page.getByLabel("Account name (as the bank prints it)").fill("TEST MERCHANT");
  const wizard = page.getByTestId("onboarding");
  const create = page.getByRole("button", { name: "Create ad and lock USDC" });

  // Self-transfer shape (T30): a genuine alert, but to somebody else's inbox.
  await wizard.getByTestId("onboarding-eml").setInputFiles({ name: "other.eml", mimeType: "message/rfc822", buffer: Buffer.from(await alert("someone.else@example.com")) });
  await expect(wizard.locator("[data-check=inbox]")).toHaveAttribute("data-ok", "false");
  await expect(wizard.getByText(/Addressed to someone.else@example.com/)).toBeVisible();
  await expect(wizard.locator("[data-check=proof]")).toHaveCount(0);
  await expect(create).toBeDisabled();

  // One digit edited after the bank signed it (T3): stopped before any proof is attempted.
  await wizard.getByTestId("onboarding-eml").setInputFiles({ name: "edited.eml", mimeType: "message/rfc822", buffer: Buffer.from(await alert(inbox, true)) });
  await expect(wizard.locator("[data-check=signed]")).toHaveAttribute("data-ok", "false");
  await expect(wizard.locator("[data-check=proof]")).toHaveCount(0);
  await expect(create).toBeDisabled();

  // Not an email at all.
  await wizard.getByTestId("onboarding-eml").setInputFiles({ name: "screenshot.eml", mimeType: "message/rfc822", buffer: Buffer.from("just text, no headers\n") });
  await expect(wizard.locator("[data-check=bank]")).toHaveAttribute("data-ok", "false");
  await expect(create).toBeDisabled();
});
