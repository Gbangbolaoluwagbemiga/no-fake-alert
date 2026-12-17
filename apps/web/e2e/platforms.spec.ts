import { expect, test } from "@playwright/test";
import { orders } from "@nofakealert/sdk";

/**
 * Proof of payment for any P2P platform, end to end on testnet: a fictional platform opens an
 * nfa-attest order for the demo desk merchant, a forged alert is rejected, the genuine
 * TestBank alert is proven by the desk's Teller (any-platform mode), the platform receives a
 * signed webhook and confirms on-chain, and the same alert is refused on the second platform.
 */
test("platforms: order → forged alert refused → proven payment → signed webhook → reuse refused on another platform", async ({ page }) => {
  await page.goto("/platforms");
  await expect(page.getByRole("heading", { name: /Proof of naira payment, for every P2P platform/ })).toBeVisible();
  const card = page.locator("div").filter({ has: page.getByText("Demo Platform A", { exact: true }) }).filter({ has: page.getByRole("button", { name: "Open order" }) }).last();

  await card.getByLabel("Demo Platform A order amount in naira").fill("18000");
  await card.getByRole("button", { name: "Open order" }).click();
  await expect(card.getByText("Waiting for payment")).toBeVisible({ timeout: 90_000 });
  const amountText = await card.getByText(/^₦18,\d{3}\.00$/).textContent();
  expect(amountText).toMatch(/^₦18,\d{3}\.00$/); // the contract added a unique ₦1–999
  await expect(card.getByText(/^NFA-[A-Z0-9]{6}$/)).toBeVisible();
  const orderPrefix = (await card.getByText(/^[0-9a-f]{10}…$/).textContent())!.slice(0, 10);

  await card.getByRole("button", { name: "Send a forged alert" }).click();
  await expect(card.getByText(/Forged alert rejected by Teller/)).toBeVisible({ timeout: 60_000 });

  await card.getByRole("button", { name: "Buyer pays (TestBank)" }).click();
  await expect(card.getByText("Payment proven")).toBeVisible({ timeout: 180_000 });
  await expect(card.getByText(/On-chain: order Verified/)).toBeVisible();
  await expect(card.getByText(/received a signed/)).toBeVisible({ timeout: 90_000 });
  await expect(card.getByText(/released its own escrow/)).toBeVisible({ timeout: 30_000 });

  // The chain agrees, read directly with the SDK (no trust in the API).
  const api = process.env.E2E_API_URL ?? "https://api-production-01a06e64.up.railway.app";
  const demo = await (await page.request.get(`${api}/demo/platforms`)).json() as { platforms: { a: { address: string } } };
  const events = await (await page.request.get(`${api}/events?contract=attest&topic=payment_verified&limit=20`)).json() as { events: Array<{ value: { order_id: string; platform: string } }> };
  const ev = events.events.find((e) => e.value.platform === demo.platforms.a.address && e.value.order_id.startsWith(orderPrefix));
  expect(ev).toBeTruthy();
  expect(await orders().isVerified(demo.platforms.a.address, ev!.value.order_id)).toBe(true);

  await page.getByRole("button", { name: /Reuse the alert on Demo Platform B/ }).click();
  await expect(page.getByText(/Refused by the contract\. This alert was already used\./)).toBeVisible({ timeout: 120_000 });
});
