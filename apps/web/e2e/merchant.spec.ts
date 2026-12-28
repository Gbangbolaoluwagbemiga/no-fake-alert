import { expect, test } from "@playwright/test";
import { Asset, BASE_FEE, Horizon, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import { clients, decodeReference, reader, TESTNET } from "@nofakealert/sdk";

const API = process.env.E2E_API_URL ?? "https://api-production-01a06e64.up.railway.app";
const USDC = new Asset("USDC", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");
const INBOX = `merchant.${Date.now()}@example.com`;

test("passkey merchant: faucet, create an ad, and release a buyer's deal by proving the alert in the browser", async ({ page, context }) => {
  test.setTimeout(480_000);
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });

  page.on("console", (m) => { if (m.type() === "error") console.log("[browser]", m.text().slice(0, 300)); });
  await page.goto("/merchant");
  await page.getByRole("button", { name: "Sign in" }).first().click();
  await page.getByRole("button", { name: "Create a new wallet" }).click();
  await expect(page.getByText("Your desk")).toBeVisible({ timeout: 120_000 }).catch(async (e) => {
    console.log("[toasts]", await page.locator("[data-sonner-toast]").allTextContents());
    throw e;
  });

  await page.getByRole("button", { name: "Get test USDC" }).click();
  await expect(page.getByText("25 testnet USDC on its way")).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText("25.00").first()).toBeVisible({ timeout: 60_000 });

  await page.getByLabel("Alert inbox (your bank emails it)").fill(INBOX);
  await page.getByLabel("Account last 4").fill("7788");
  await page.getByLabel("Account name (as the bank prints it)").fill("TEST MERCHANT");
  // Onboarding: ads stay locked until one alert passes every check a buyer's payment will face.
  await expect(page.getByRole("button", { name: "Create ad and lock USDC" })).toBeDisabled();
  // The page shifts as checks finish, and a click can miss a moving button: a press counts once work starts.
  const sendAlert = page.getByRole("button", { name: /Send me a ₦1.00 TestBank alert/ });
  await expect(async () => {
    if (await sendAlert.isEnabled()) await sendAlert.click({ timeout: 2_000 });
    await expect(sendAlert).toBeDisabled({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  const wizard = page.getByTestId("onboarding");
  await expect(wizard.getByText("verified", { exact: true })).toBeVisible({ timeout: 240_000 });
  for (const id of ["bank", "inbox", "signed", "proof", "verifier", "binding", "account", "registry"]) {
    await expect(wizard.locator(`[data-check=${id}]`)).toHaveAttribute("data-ok", "true");
  }
  const createAd = page.getByRole("button", { name: "Create ad and lock USDC" });
  await expect(async () => {
    if (await createAd.isEnabled()) await createAd.click({ timeout: 2_000 });
    await expect(page.getByText("Create ad: confirm with your passkey…")).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await expect(page.getByText("Ad live with USDC locked in the escrow")).toBeVisible({ timeout: 180_000 });

  // Find the new ad and take it as a separate buyer (plain G account with a USDC trustline).
  const ads = await reader().ads();
  const ad = ads.reverse().find((a) => a.recipient.last4 === 7788 && a.active)!;
  expect(ad).toBeTruthy();

  // Cloud Teller: a scoped key made in this browser goes on the ad, and the deploy variables are
  // filled in for this merchant (the secret is only ever in the page, never sent anywhere).
  const cloud = page.getByTestId("teller-cloud");
  await expect(cloud).toBeVisible();
  await cloud.getByRole("button", { name: "Generate a Teller key" }).click();
  const pub = (await cloud.getByText(/^Public key:/).textContent({ timeout: 30_000 }))!.match(/G[A-Z2-7]{55}/)![0];
  await cloud.getByRole("button", { name: /Put it on/ }).click();
  await expect(page.getByText(/Teller key set on/)).toBeVisible({ timeout: 180_000 });
  expect((await reader().ad(ad.id)).teller_signer).toBe(pub);
  const vars = await cloud.locator("pre").textContent();
  expect(vars).toContain(`AD_IDS=${ad.id}`);
  expect(vars).toContain("BANK=TESTBANK");
  expect(vars).toMatch(/TELLER_SECRET=S[A-Z2-7]{55}/);
  expect(vars).toMatch(/TELLER_LINK_TOKEN=[0-9a-f]{48}/);
  await expect(cloud.getByRole("link", { name: "Deploy to Render" })).toHaveAttribute("href", /render\.com\/deploy\?repo=https:\/\/github\.com\/Gbangbolaoluwagbemiga\/no-fake-alert/);
  const buyer = Keypair.random();
  await fetch(`https://friendbot.stellar.org/?addr=${buyer.publicKey()}`);
  const horizon = new Horizon.Server(TESTNET.horizonUrl);
  const t = new TransactionBuilder(await horizon.loadAccount(buyer.publicKey()), { fee: BASE_FEE, networkPassphrase: TESTNET.networkPassphrase })
    .addOperation(Operation.changeTrust({ asset: USDC })).setTimeout(60).build();
  t.sign(buyer);
  await horizon.submitTransaction(t);
  const { escrow } = clients(TESTNET, { publicKey: buyer.publicKey(), ...basicNodeSigner(buyer, TESTNET.networkPassphrase) });
  // take_ad returns the deal id: read that deal directly (other specs open deals concurrently).
  const sent = await (await escrow.take_ad({ ad_id: ad.id, taker: buyer.publicKey(), amount: 20_000_000n, recipient: undefined })).signAndSend();
  const dealId = sent.result.unwrap();
  const deal = await reader().deal(Number(dealId));
  expect(deal.payer).toBe(buyer.publicKey());

  // TestBank emails the merchant's inbox; the merchant proves it here.
  const r = await (await fetch(`${API}/testbank/alert`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ to: INBOX, amountKobo: deal.naira_kobo.toString(), last4: "7788", senderName: "TEST BUYER", narration: decodeReference(deal.reference) }),
  })).json() as { eml: string };
  await page.reload();
  // The deal's link, not any "#5": an ad can have the same number.
  const link = page.getByRole("link", { name: `#${deal.id}`, exact: true });
  await expect(link).toBeVisible({ timeout: 60_000 });
  await link.locator("xpath=ancestor::div[contains(@class,'rounded-2xl')][1]").locator("input[type=file]")
    .setInputFiles({ name: "alert.eml", mimeType: "message/rfc822", buffer: Buffer.from(r.eml) });
  await expect(page.getByText("Proof verified on Stellar. USDC released to the buyer.")).toBeVisible({ timeout: 240_000 });
  expect((await reader().deal(deal.id)).state).toBe(3);
});
