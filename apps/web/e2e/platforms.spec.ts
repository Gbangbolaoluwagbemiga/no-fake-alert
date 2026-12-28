import { expect, test } from "@playwright/test";
import { formatNaira, orders } from "@nofakealert/sdk";

/**
 * Proof of payment for any P2P platform, end to end on testnet: a fictional platform opens an
 * nfa-attest order for the demo desk merchant, a forged alert is rejected, the buyer pays from
 * their TestBank account (the balance drops by exactly the order amount), the genuine alert is
 * proven by the desk's Teller (any-platform mode), the platform receives a signed webhook and
 * confirms on-chain, and the same alert is refused on the second platform.
 */

const naira = (t: string | null) => Number((t ?? "").replace(/[₦,]/g, ""));

/** Opens a TestBank account with ₦200,000 of test naira, as a buyer would. */
async function topUp(page: import("@playwright/test").Page) {
  const acct = page.getByTestId("testbank-account").first();
  await acct.getByRole("button", { name: /Get ₦200,000 test naira/ }).click();
  await expect(acct.getByTestId("testbank-balance")).toHaveText(/^₦[\d,]+\.00$/, { timeout: 30_000 });
  return naira(await acct.getByTestId("testbank-balance").textContent());
}
test("platforms: order → forged alert refused → proven payment → signed webhook → reuse refused on another platform", async ({ page }) => {
  await page.goto("/platforms");
  await expect(page.getByRole("heading", { name: /Proof of naira payment, for every P2P platform/ })).toBeVisible();
  const card = page.getByTestId("platform-card-a");
  await card.getByTestId("merchant-a-desk").click();

  await card.getByLabel("Demo Platform A order amount in naira").fill("18000");
  await card.getByRole("button", { name: "Open order" }).click();
  await expect(card.getByText("Waiting for payment")).toBeVisible({ timeout: 90_000 });
  const amountText = await card.getByText(/^₦18,\d{3}\.00$/).textContent();
  expect(amountText).toMatch(/^₦18,\d{3}\.00$/); // the contract added a unique ₦1–999
  await expect(card.getByText(/^NFA-[A-Z0-9]{6}$/)).toBeVisible();
  const orderPrefix = (await card.getByText(/^[0-9a-f]{10}…$/).textContent())!.slice(0, 10);

  await card.getByRole("button", { name: "Send a forged alert" }).click();
  await expect(card.getByText(/Forged alert rejected by Teller/)).toBeVisible({ timeout: 60_000 });
  const forged = card.getByTestId("forged-email");
  await forged.getByRole("button", { name: "See the email" }).click();
  await expect(forged.getByText("The signature is broken.")).toBeVisible();

  // No test naira, no genuine payment: the forged alert above needed none.
  const pay = card.getByRole("button", { name: /^Send ₦18,\d{3}\.00 from TestBank$/ });
  await expect(pay).toBeDisabled();
  const before = await topUp(page);
  await pay.click();
  await expect(page.getByTestId("testbank-balance").first()).toHaveText(formatNaira(BigInt(before - naira(amountText)) * 100n), { timeout: 30_000 });
  // The buyer uploads nothing: what the payment is judged on is the bank's email to the merchant.
  const mail = card.getByTestId("bank-email");
  await mail.getByRole("button", { name: "See the email" }).click();
  await expect(mail.getByText(`TestBank Credit: NGN ${amountText!.slice(1)}`)).toBeVisible();
  await expect(mail.getByText("To desk@merchant.testbank.nfa")).toBeVisible();
  await expect(mail.getByText("TestBank's signature is valid.")).toBeVisible();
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

/**
 * The same integration with a merchant whose Teller is its own cloud service (D-040): the
 * platform opens an order for the cloud desk, the buyer pays from TestBank, and that merchant's
 * Teller (not the API) proves it and marks the platform's order paid on-chain.
 */
test("platforms: a merchant's cloud Teller proves another platform's order", async ({ page }) => {
  await page.goto("/platforms");
  const card = page.getByTestId("platform-card-b");
  await expect(card.getByTestId("merchant-b-cloud")).toBeVisible({ timeout: 30_000 });
  await card.getByTestId("merchant-b-cloud").click();
  await card.getByLabel("Demo Platform B order amount in naira").fill("12000");
  await card.getByRole("button", { name: "Open order" }).click();
  await expect(card.getByText("Waiting for payment")).toBeVisible({ timeout: 90_000 });
  await expect(card.getByText(/To NFA CLOUD DESK, TestBank ••••7788 · its Teller runs its own cloud service/)).toBeVisible();
  const amountText = await card.getByText(/^₦12,\d{3}\.00$/).textContent();

  const before = await topUp(page);
  await card.getByRole("button", { name: /^Send ₦12,\d{3}\.00 from TestBank$/ }).click();
  await expect(page.getByTestId("testbank-balance").first()).toHaveText(formatNaira(BigInt(before - naira(amountText)) * 100n), { timeout: 30_000 });
  await expect(card.getByText("Payment proven")).toBeVisible({ timeout: 180_000 });
  await expect(card.getByText(/Merchant's Teller proved the genuine alert/)).toBeVisible();
  await expect(card.getByText(/On-chain: order Verified/)).toBeVisible();
  await expect(card.getByText(/received a signed/)).toBeVisible({ timeout: 90_000 });
});

/** The visitor is the merchant: the same path a real GTBank account takes, run here with TestBank. */
test("platforms: an order to the visitor's own account is proven in their browser", async ({ page }) => {
  const mine = "own-bank-e2e@example.com";
  await page.goto("/platforms");
  const own = page.getByTestId("own-bank");
  await own.getByRole("radio", { name: "Kuda" }).click();
  await expect(own.getByTestId("own-bank-unsupported")).toContainText("can't pay an order yet");
  await expect(own.getByRole("button", { name: "Open an order to my account" })).toHaveCount(0);

  await own.getByRole("radio", { name: "TestBank (demo)" }).click();
  await own.getByLabel("Email your bank sends alerts to").fill(mine);
  await own.getByLabel("Your account, last 4 digits").fill("4321");
  const opened = page.waitForRequest((r) => r.url().endsWith("/own-orders"));
  await own.getByRole("button", { name: "Open an order to my account" }).click();
  expect((await opened).postData()).not.toContain(mine);
  await expect(own.getByTestId("own-bank-amount")).toContainText(/₦(1\d\d|[2-9]\d\d|1,0\d\d)\.00/, { timeout: 60_000 });

  // The tab can be closed while a real transfer is on its way.
  await page.reload();
  await expect(own.getByTestId("own-bank-amount")).toBeVisible();
  await own.getByLabel("Email you entered").fill(mine);
  const proof = page.waitForRequest((r) => r.url().endsWith("/proof"), { timeout: 180_000 });
  await own.getByRole("button", { name: /Create TestBank's alert and prove it/ }).click();
  const sent = (await proof).postData() ?? "";
  expect(sent).not.toContain(mine);
  expect(sent).not.toContain("DKIM-Signature");
  await expect(own.getByTestId("own-bank-paid")).toContainText("Demo payment proven on Stellar", { timeout: 90_000 });
  await expect(own.getByRole("link", { name: "See the transaction" })).toBeVisible();
});

/** Zenith's alerts identify the account holder, not the inbox (D-049), so the order asks for that and keeps it here. */
test("platforms: a Zenith order asks for the account holder and never sends the name or number", async ({ page }) => {
  await page.goto("/platforms");
  const own = page.getByTestId("own-bank");
  await own.getByRole("radio", { name: "Zenith Bank (beta)" }).click();
  await own.getByLabel("Account name, as on your alerts").fill("Ada Fictional Customer");
  await own.getByLabel("Your account number (10 digits)").fill("0123456789");
  const opened = page.waitForRequest((r) => r.url().endsWith("/own-orders"));
  await own.getByRole("button", { name: "Open an order to my account" }).click();
  const sent = (await opened).postData() ?? "";
  expect(sent).toContain('"last4":6789');
  for (const secret of ["0123456789", "ADA", "Ada", "FICTIONAL"]) expect(sent).not.toContain(secret);
  await expect(own.getByTestId("own-bank-amount")).toBeVisible({ timeout: 60_000 });
  await expect(own.getByTestId("own-bank-file")).toBeAttached();
});
